// The browser's end of one datagram channel through a tunnel integration's host, over the port the stream was delivered on. The
// browser stands where the broker stands to a page's UDP socket: what the loopback client sends is pumped to the document
// behind the same credit window (broker/transport/relay/datagram-pump.ts), and what the document sends is taken by the same
// sink (datagram-sink.ts). A datagram may be lost, so a full queue drops and counts, and never pauses anybody. Everything the
// document sends is hostile: a frame that is not one a datagram channel may send ends the channel.
import { LIMITS } from '../../contracts/limits.js'
import type { Datagram, OrivonErrorCode } from '../../contracts/index.js'
import { createDatagramPump } from '../../broker/transport/relay/datagram-pump.js'
import { createDatagramSink } from '../../broker/transport/relay/datagram-sink.js'
import { malformedSendDestination, parseRendererToBrokerMessage, parseSendMany } from '../../broker/transport/relay/port-messages.js'
import type { PortLike } from '../../broker/transport/relay/port-transport.js'
import type { UdpChannel, UdpDatagram } from '../route/socks-server.js'

/** The datagrams either direction holds for a reader that has not come yet; past it the newest are dropped. */
export const TUNNEL_DATAGRAM_QUEUE = 256
/** The longest a destination may be, as a tunnel-open's host is. */
const MAX_ADDRESS_LENGTH = 253

export function datagramRelayOf (id: number, port: PortLike, log: (message: string) => void, onEnded: () => void): { readonly value: UdpChannel, readonly stop: (code?: OrivonErrorCode) => void } {
  const handleId = String(id)
  let ended = false
  let dropped = 0
  const toDocument: Datagram[] = []
  const arrived: UdpDatagram[] = []
  let pulling: (() => void) | undefined
  let receiving: (() => void) | undefined

  const post = (message: Parameters<PortLike['postMessage']>[0]): void => {
    try {
      port.postMessage(message)
    } catch (error) {
      log(`[tunnel] a datagram frame could not be posted to the host: ${String(error)}`)
    }
  }

  const readable = new ReadableStream<Datagram>({
    pull: async (controller) => {
      while (toDocument.length === 0 && !ended) await new Promise<void>((resolve) => { pulling = resolve })
      const next = toDocument.shift()
      if (next === undefined) controller.close()
      else controller.enqueue(next)
    }
  }, { highWaterMark: 0 })

  const pump = createDatagramPump({
    handleId,
    readable,
    send: post,
    initialCredit: LIMITS.inboundDatagramWindow,
    initialCreditBytes: LIMITS.inboundDatagramWindowBytes,
    droppedInbound: () => dropped,
    onStreamFailed: (code) => { stop(code) }
  })

  const sink = createDatagramSink({
    handleId,
    send: post,
    windowDatagrams: LIMITS.outboundDatagramWindow,
    sendDatagram: async (datagram) => {
      // A copy: the datagrams of a batch are views of one buffer, which one that waits here would keep whole.
      if (arrived.length < TUNNEL_DATAGRAM_QUEUE) arrived.push({ data: datagram.data.slice(), host: datagram.address, port: datagram.port })
      receiving?.()
      return { sent: true }
    },
    onSinkFailed: (code) => { stop(code) }
  })

  function stop (code?: OrivonErrorCode): void {
    if (ended) return
    ended = true
    pump.stop(code)
    sink.stop()
    try { port.close() } catch { /* already closed */ }
    toDocument.length = 0
    arrived.length = 0
    pulling?.()
    receiving?.()
    onEnded()
  }

  port.onMessage((raw) => {
    if (ended) return
    const malformed = malformedSendDestination(raw, handleId)
    if (malformed !== undefined) { sink.refuseInvalid(malformed.address, malformed.port); return }
    const batch = parseSendMany(raw, handleId)
    if (batch !== undefined) { sink.handleSendMany(batch); return }
    const message = parseRendererToBrokerMessage(raw)
    if (message === undefined || message.handleId !== handleId || (message.kind !== 'send' && message.kind !== 'datagram-credit')) {
      log('[tunnel] a datagram channel ended: a frame it may not send')
      stop('invalid')
      return
    }
    if (message.kind === 'datagram-credit') pump.handleCredit(message)
    else if (message.address.length > MAX_ADDRESS_LENGTH) sink.refuseInvalid(message.address.slice(0, MAX_ADDRESS_LENGTH), message.port)
    else sink.handleSend(message)
  })
  port.onClose(() => { stop('closed') })

  const channel: UdpChannel = {
    async sendTo (host, destination, data) {
      if (ended) throw new Error('the datagram channel is closed')
      if (toDocument.length >= TUNNEL_DATAGRAM_QUEUE) { dropped += 1; return }
      toDocument.push({ data: data.slice(), address: host, port: destination, family: host.includes(':') ? 'IPv6' : 'IPv4' })
      pulling?.()
    },
    async recv (timeoutMs) {
      for (;;) {
        const next = arrived.shift()
        if (next !== undefined) return next
        if (ended) throw new Error('the datagram channel is closed')
        const woke = await new Promise<boolean>((resolve) => {
          const timer = timeoutMs === undefined ? undefined : setTimeout(() => { receiving = undefined; resolve(false) }, timeoutMs)
          timer?.unref?.()
          receiving = () => { clearTimeout(timer); receiving = undefined; resolve(true) }
        })
        if (!woke) throw new Error('receiving a datagram timed out')
      }
    },
    close () { stop() }
  }

  return { value: channel, stop }
}
