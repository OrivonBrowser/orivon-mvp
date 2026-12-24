import type { OrivonErrorCode } from '../../../contracts/errors.js'
import { WRITE_HEARTBEAT_MS } from '../../../contracts/ipc.js'
import type { Datagram, SendAckMessage, SendFailedMessage, SendMessage } from '../../../contracts/index.js'
import type { SendOutcome } from '../../broker-contracts.js'
import type { BatchedDatagram } from '../../../shared/datagram-batch.js'

// The OUTBOUND half of the datagram relay -- ./port-sink.ts's counterpart, and
// the place A87's decision actually lives.
//
// THE ONE RULE THAT MAKES THIS FILE DIFFERENT FROM ./port-sink.ts: a REFUSED
// datagram is not a failure of the socket. A destination outside the granted
// `udp.send` patterns is ordinary traffic for a P2P app -- a DHT peer list
// routinely names private addresses -- so a refusal is counted and reported,
// and the socket stays usable. Only a renderer IGNORING ITS WINDOW fails the
// handle, because that is not traffic, it is a broken or hostile renderer.

export interface DatagramSinkOptions {
  readonly handleId: string
  readonly send: (message: SendAckMessage | SendFailedMessage) => void
  /** The broker's already-authorising send -- see ../../index.ts's `authorisedSend`. */
  readonly sendDatagram: (datagram: Datagram) => Promise<SendOutcome>
  /** LIMITS.outboundDatagramWindow in production; a caller-supplied number in tests. */
  readonly windowDatagrams: number
  /** Called once if the renderer exceeds its window. NOT called for a refused datagram. */
  readonly onSinkFailed?: (code: OrivonErrorCode, error: unknown) => void
}

export interface DatagramSink {
  readonly handleSend: (message: SendMessage) => void
  /** The datagrams of one batch, in order, each as a `handleSend` of its own. */
  readonly handleSendMany: (datagrams: readonly BatchedDatagram[]) => void
  /** Refuses a send that failed shape validation, as 'invalid', so the renderer's window slot for it is released like any other refusal. */
  readonly refuseInvalid: (address: string, port: number) => void
  readonly stop: () => void
}

export function createDatagramSink (options: DatagramSinkOptions): DatagramSink {
  const { handleId, send, sendDatagram, windowDatagrams, onSinkFailed } = options

  let stopped = false
  let inFlight = 0
  let dropped = 0
  let pendingAcks = 0
  let ackScheduled = false
  let lateAck: ReturnType<typeof setImmediate> | undefined
  let heartbeat: ReturnType<typeof setInterval> | undefined

  // Coalesced on a microtask rather than sent per datagram. A burst of sends
  // that all complete in one turn -- the common case, since handing a datagram
  // to the OS does not wait on the network -- becomes one ack instead of one
  // per packet, which is the same per-message cost CREDIT_COALESCE_BYTES
  // exists to avoid on the byte path. The system answers each datagram of a
  // batch in a callback of its own, so while others are in flight the ack waits
  // for the last of them, at most to the end of this turn of the loop.
  function ack (): void {
    ackScheduled = false
    if (lateAck !== undefined) { clearImmediate(lateAck); lateAck = undefined }
    if (stopped || pendingAcks === 0) return
    const datagramsAccepted = pendingAcks
    pendingAcks = 0
    send({ kind: 'send-ack', handleId, datagramsAccepted })
  }

  function scheduleAck (): void {
    if (inFlight > 0) {
      lateAck ??= setImmediate(ack)
      return
    }
    if (ackScheduled) return
    ackScheduled = true
    queueMicrotask(ack)
  }

  // A datagram may wait long, for a tunnel that is starting or a name that is slow, and the page takes a port that says
  // nothing for dead (../../../preload/ports/datagram.ts). One timer for the socket's life, silent while nothing waits.
  function keepAlive (): void {
    if (heartbeat !== undefined) return
    heartbeat = setInterval(() => { if (inFlight > 0) send({ kind: 'send-ack', handleId, datagramsAccepted: 0 }) }, WRITE_HEARTBEAT_MS)
    heartbeat.unref()
  }

  // `address`/`port` are the destination from the SendMessage this refuses --
  // not the outcome, which never carried them -- so the preload can build the
  // SendRefusal the app sees on `UdpSocket.refusals` (open-questions.md A87)
  // without a second round trip.
  function reportRefusal (
    outcome: Extract<SendOutcome, { sent: false }>,
    address: string,
    port: number
  ): void {
    dropped += 1
    const message: SendFailedMessage = outcome.platformCode === undefined
      ? { kind: 'send-failed', handleId, code: outcome.code, dropped, address, port }
      : { kind: 'send-failed', handleId, code: outcome.code, platformCode: outcome.platformCode, dropped, address, port }
    send(message)
  }

  function sendOne (message: BatchedDatagram): void {
    if (stopped) return
    if (inFlight >= windowDatagrams) {
      // Terminal, matching ../port-sink.ts's own window-violation branch:
      // without this, every further handleSend() call re-enters this same
      // branch and re-fires onSinkFailed (which calls socket.fail()) once
      // per message for as long as a broken or hostile renderer keeps
      // sending, instead of failing the handle exactly once.
      stopped = true
      clearInterval(heartbeat)
      onSinkFailed?.('limit', new Error(`more than ${String(windowDatagrams)} datagrams in flight`))
      return
    }
    inFlight += 1
    keepAlive()
    // `family` is not carried on the wire: the destination decides it, and
    // the adapter reads it off the address it is given. Filled in here so
    // the Datagram type is honestly satisfied rather than cast away.
    const datagram: Datagram = {
      data: message.data,
      address: message.address,
      port: message.port,
      family: message.address.includes(':') ? 'IPv6' : 'IPv4',
      ...(message.ttl === undefined ? {} : { ttl: message.ttl })
    }
    sendDatagram(datagram).then(
      (outcome) => {
        inFlight -= 1
        if (stopped) return
        if (outcome.sent) {
          pendingAcks += 1
          scheduleAck()
        } else {
          reportRefusal(outcome, message.address, message.port)
        }
      },
      (error: unknown) => {
        // `sendDatagram` promises it never rejects (../../broker-contracts.ts's
        // SendOutcome). Guarded anyway: this chain is nobody's awaited
        // promise, so a rejection escaping here is an unhandled rejection,
        // which on the Electron main process takes the whole browser down.
        inFlight -= 1
        if (stopped) return
        reportRefusal({ sent: false, code: 'internal' }, message.address, message.port)
        console.error('[broker] a udp send rejected, which it must not', error)
      }
    )
  }

  return {
    handleSend (message) {
      if (message.handleId === handleId) sendOne(message)
    },
    handleSendMany (datagrams) {
      for (const datagram of datagrams) sendOne(datagram)
    },
    refuseInvalid (address, port) {
      if (stopped) return
      reportRefusal({ sent: false, code: 'invalid' }, address, port)
    },
    stop () {
      stopped = true
      if (lateAck !== undefined) clearImmediate(lateAck)
      clearInterval(heartbeat)
    }
  }
}
