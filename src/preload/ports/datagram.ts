import type { OrivonError, OrivonErrorCode } from '../../contracts/errors.js'
import type { SendRefusal } from '../../contracts/handles.js'
import type { BrokerToRendererMessage } from '../../contracts/ipc.js'
import { DATAGRAM_CREDIT_COALESCE, WRITE_SILENCE_TIMEOUT_MS } from '../../contracts/ipc.js'
import { LIMITS } from '../../contracts/limits.js'
import type { DatagramsMessage, SendManyMessage } from '../../shared/datagram-batch.js'
import type { PortLike } from './socket.js'
import { toOrivonError } from '../orivon-error.js'
import { watchSilence } from './silence.js'

// The isolated-world state machine for ONE UDP socket's dedicated port --
// ./socket.ts's counterpart, and the preload-side end of
// ../../broker/transport/relay/datagram-pump.ts and datagram-sink.ts.
//
// TWO THINGS ARE COUNTED HERE RATHER THAN THROWN, and both are A87:
// a refused outbound datagram resolves its send and bumps droppedOutbound,
// and inbound loss arrives as a running total. Neither may reject, because
// the only way ../preload's main world could surface a rejection is by
// erroring the app's stream, which kills the socket.

/** The datagram shape crossing the bridge. `family` is informational on the way out. */
export interface WireDatagram {
  readonly data: Uint8Array
  readonly address: string
  readonly port: number
  readonly family: 'IPv4' | 'IPv6'
  /** On a datagram going out: `Datagram.ttl`. */
  readonly ttl?: number
}

export interface DatagramPortOptions {
  readonly handleId: string
  readonly port: PortLike
  /** LIMITS.outboundDatagramWindow in production; a caller-supplied number in tests. */
  readonly windowDatagrams?: number
  /** WRITE_SILENCE_TIMEOUT_MS in production; overridable in tests. */
  readonly silenceTimeoutMs?: number
  /** Settles once the browser has answered anything: a busy one is waited for (./silence.ts). */
  readonly browserAnswers?: () => Promise<unknown>
}

export interface DatagramPort {
  onDatagram: (cb: (datagram: WireDatagram) => void) => void
  /** Several at once, still packed: the page's end takes them apart, so that they cross the bridge as one buffer (../../shared/datagram-batch.ts). */
  onDatagrams: (cb: (data: Uint8Array, peers: readonly string[]) => void) => void
  /** Fires once when the read side reaches a terminal state. */
  onReadEnd: (cb: (code: OrivonErrorCode | undefined) => void) => void
  /** Fires once per refused outbound datagram (A87), alongside `onDropped`'s running count. */
  onRefusal: (cb: (refusal: SendRefusal) => void) => void
  /** The consumer reports what it drained; coalesced into DatagramCreditMessages. */
  reportConsumed: (datagrams: number, bytes: number) => void
  /**
   * Queues one datagram. Resolves once it has been POSTED and the outbound
   * window has room -- not once it reached the peer, which UDP never tells
   * anyone. NEVER REJECTS for a refusal: a datagram the broker declined
   * resolves like any other and shows up in `droppedOutbound` instead. Rejects
   * 'invalid' only for a datagram that cannot be posted to the port at all.
   */
  send: (datagram: WireDatagram) => Promise<void>
  /** Posts `count` packed datagrams. The caller keeps to the outbound window, which `onSettled` tells it of; `send` counts in the same one. */
  sendMany: (data: Uint8Array, peers: readonly string[], count: number) => void
  /** Fires with how many sends were answered: that much of the outbound window is free again. The whole window once the port is over. */
  onSettled: (cb: (count: number) => void) => void
  /** Fires whenever either loss counter moves. Push-based so the main world never has to call back synchronously. */
  onDropped: (cb: (inbound: number, outbound: number) => void) => void
  /** Fires once if the port goes silent with sends outstanding. */
  onFatal: (cb: (code: OrivonErrorCode) => void) => void
  readonly closed: Promise<void>
  /** Local cleanup only -- stops the timer and the message listener. Sends nothing. */
  dispose: () => void
}

export function createDatagramPort (options: DatagramPortOptions): DatagramPort {
  const { handleId, port } = options
  const windowDatagrams = options.windowDatagrams ?? LIMITS.outboundDatagramWindow
  const silenceTimeoutMs = options.silenceTimeoutMs ?? WRITE_SILENCE_TIMEOUT_MS

  let datagramCb: ((datagram: WireDatagram) => void) | undefined
  let readEndCb: ((code: OrivonErrorCode | undefined) => void) | undefined
  let droppedCb: ((inbound: number, outbound: number) => void) | undefined
  let refusalCb: ((refusal: SendRefusal) => void) | undefined
  let fatalCb: ((code: OrivonErrorCode) => void) | undefined
  let datagramsCb: ((data: Uint8Array, peers: readonly string[]) => void) | undefined
  let settledCb: ((count: number) => void) | undefined

  let disposed = false
  let droppedInbound = 0
  let droppedOutbound = 0

  let consumedDatagrams = 0
  let consumedBytes = 0
  let creditFlushScheduled = false

  let outstanding = 0
  const waiting: Array<() => void> = []
  // Separate from `disposed`: dispose() is local-only cleanup, but a queued
  // send must also stop resuming once the port ends remotely or goes silent
  // -- releaseAll() below wakes every waiting send() at once, and each one's
  // post-await check needs to see every one of those three reasons, not just
  // a local dispose().
  let terminated = false

  let closedSettled = false
  let resolveClosed: () => void = () => {}
  let rejectClosed: (error: OrivonError) => void = () => {}
  const closed = new Promise<void>((resolve, reject) => { resolveClosed = resolve; rejectClosed = reject })
  // Handled on THIS reference only, for the same reason ./socket.ts does
  // it: an app that never touches `closed` must not produce an unhandled
  // rejection on every abrupt close. The main world derives a fresh promise.
  closed.catch(() => {})

  function settleClosed (error?: OrivonError): void {
    if (closedSettled) return
    closedSettled = true
    if (error === undefined) resolveClosed(); else rejectClosed(error)
  }

  function noteDrops (): void {
    droppedCb?.(droppedInbound, droppedOutbound)
  }

  function flushCredit (): void {
    creditFlushScheduled = false
    if (consumedDatagrams <= 0) return
    port.postMessage({
      kind: 'datagram-credit', handleId, datagramsConsumed: consumedDatagrams, bytesConsumed: consumedBytes
    })
    consumedDatagrams = 0
    consumedBytes = 0
  }

  const silence = watchSilence({
    ms: silenceTimeoutMs,
    browserAnswers: options.browserAnswers,
    onDead: () => {
      // Unlike a TCP write, handing a datagram to the OS never waits on the
      // network -- so silence with sends outstanding is a dead transport, not
      // a slow peer (contracts/ipc.ts's DROP_REPORT_MS note).
      const error = toOrivonError('timeout', { message: 'the datagram port went silent' })
      terminated = true
      fatalCb?.('timeout')
      settleClosed(error)
      releaseAll()
    }
  })

  function armSilence (): void {
    if (!silence.running() && !disposed) silence.restart()
  }

  /** Lets queued senders through as the window reopens. */
  function drainWaiting (): void {
    while (outstanding < windowDatagrams && waiting.length > 0) {
      const next = waiting.shift()
      next?.()
    }
  }

  function releaseAll (): void {
    outstanding = 0
    while (waiting.length > 0) waiting.shift()?.()
    settledCb?.(windowDatagrams)
  }

  function settleOutstanding (count: number): void {
    outstanding = Math.max(0, outstanding - count)
    // Any answer ends a silence: a steady sender always has something outstanding.
    silence.stop()
    if (outstanding > 0) armSilence()
    drainWaiting()
    settledCb?.(count)
  }

  port.onMessage((raw) => {
    if (disposed) return
    const message = raw as BrokerToRendererMessage | DatagramsMessage
    // Same guard socket.ts/server.ts's own onMessage already applies: a
    // malformed message, or one carrying a different handle's id, is
    // ignored rather than acted on or thrown at.
    if (message == null || typeof message !== 'object' || message.handleId !== handleId) return
    switch (message.kind) {
      case 'datagram':
        if (message.dropped > droppedInbound) { droppedInbound = message.dropped; noteDrops() }
        datagramCb?.({
          data: message.data, address: message.address, port: message.port, family: message.family
        })
        break
      case 'datagrams':
        if (message.dropped > droppedInbound) { droppedInbound = message.dropped; noteDrops() }
        datagramsCb?.(message.data, message.peers)
        break
      case 'datagram-dropped':
        if (message.dropped > droppedInbound) { droppedInbound = message.dropped; noteDrops() }
        break
      case 'send-ack':
        settleOutstanding(message.datagramsAccepted)
        break
      case 'send-failed':
        // COUNTED, NOT THROWN (A87). The send that was refused has already
        // resolved from the app's point of view; all that is left is to
        // release its window slot, move the counter, and tell whoever is
        // listening on `refusals` which destination it was.
        if (message.dropped > droppedOutbound) { droppedOutbound = message.dropped; noteDrops() }
        refusalCb?.({ address: message.address, port: message.port, code: message.code })
        settleOutstanding(1)
        break
      case 'end':
        // A genuine 'end' can arrive after the silence timeout already
        // terminated the port (armSilence's own callback), racing it -- the
        // terminal state and its onReadEnd firing belong to whichever
        // reason got there first, not both.
        if (terminated) break
        terminated = true
        readEndCb?.(message.code)
        settleClosed(message.code === undefined
          ? undefined
          : toOrivonError(message.code, { message: 'the udp socket ended' }))
        releaseAll()
        break
      // A byte-path message, or AcceptedMessage (A114, d-0028's TcpServer-only
      // kind), on a datagram port. Ignored, matching the broker relay's own
      // stance -- there is no state it could corrupt. Listed explicitly,
      // not folded into a bare default, so TypeScript narrows `message` to
      // `never` below and the NEXT new BrokerToRendererMessage member is a
      // compile error here rather than the silent gap A114 found
      // (open-questions.md A167/A185) -- see ../socket-port.ts's own
      // identical fix, applied here for the same reason.
      case 'data':
      case 'write-ack':
      case 'write-failed':
      case 'accepted':
        break
      default: {
        const exhaustive: never = message
        void exhaustive
      }
    }
  })

  return {
    onDatagram (cb) { datagramCb = cb },
    onDatagrams (cb) { datagramsCb = cb },
    onSettled (cb) { settledCb = cb },
    onReadEnd (cb) { readEndCb = cb },
    onDropped (cb) { droppedCb = cb },
    onRefusal (cb) { refusalCb = cb },
    onFatal (cb) { fatalCb = cb },
    closed,
    reportConsumed (datagrams, bytes) {
      if (disposed || datagrams <= 0) return
      consumedDatagrams += datagrams
      consumedBytes += bytes
      // Coalesced by COUNT: this is the credit the broker's window is
      // denominated in, and DATAGRAM_CREDIT_COALESCE is deliberately well
      // below the window so credit is released long before it runs out.
      if (consumedDatagrams >= DATAGRAM_CREDIT_COALESCE) {
        flushCredit()
        return
      }
      if (creditFlushScheduled) return
      creditFlushScheduled = true
      queueMicrotask(flushCredit)
    },
    async send (datagram) {
      // Over: nothing goes and nothing will answer, so the room it was counted against is given back here.
      if (terminated) { settledCb?.(1); return }
      if (outstanding >= windowDatagrams) {
        await new Promise<void>((resolve) => { waiting.push(resolve) })
        if (terminated) { settledCb?.(1); return }
      }
      // Structured clone carries a view's whole buffer, which may hold much more than this datagram.
      const data = datagram.data.byteLength < datagram.data.buffer.byteLength ? datagram.data.slice() : datagram.data
      try {
        port.postMessage({
          kind: 'send', handleId, data, address: datagram.address, port: datagram.port,
          ...(datagram.ttl === undefined ? {} : { ttl: datagram.ttl })
        })
      } catch {
        // Never posted, so no reply will ever settle it: it must hold no
        // window slot and arm no silence timer, or the socket dies 15 s later.
        drainWaiting()
        throw toOrivonError('invalid', { message: 'the datagram could not be handed to the broker' })
      }
      outstanding += 1
      armSilence()
    },
    sendMany (data, peers, count) {
      if (terminated) { settledCb?.(count); return }
      port.postMessage({ kind: 'send-many', handleId, data, peers } satisfies SendManyMessage)
      outstanding += count
      armSilence()
    },
    dispose () {
      if (disposed) return
      disposed = true
      terminated = true
      silence.stop()
      releaseAll()
      // An app-initiated close resolves `closed` (handle-contracts.md's close
      // table) rather than leaving it hanging forever now that no 'end'
      // message can ever arrive to settle it locally.
      settleClosed()
    }
  }
}
