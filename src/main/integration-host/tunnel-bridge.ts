// The browser's end of the connections routed through one tunnel integration's host. A connection is a stream: the browser asks the
// document to open one (`tunnel-open` on the host's channel), and the stream's bytes travel on a port of its own that only the
// host's main frame receives, behind the same credit windows a page's socket has (relay/port-pump.ts and port-sink.ts), never on
// the channel of calls. A datagram channel travels the same way, as ./tunnel-datagrams.ts relays it. Everything the document sends is hostile: the bridge counts each stream's bytes against the credit it gave,
// errors the stream on an overrun or a frame past the size of one, and gives credit back only when the loopback client has taken
// what the document sent. No Electron: the channel and the port delivery are given as functions, so the rules run under plain vitest.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import { parseRendererToBrokerMessage } from '../../broker/transport/relay/port-messages.js'
import { createPortPump } from '../../broker/transport/relay/port-pump.js'
import { createPortSink } from '../../broker/transport/relay/port-sink.js'
import type { PortLike, PortPair } from '../../broker/transport/relay/port-transport.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { parseFromIntegration, TUNNEL_STREAM } from '../../integrations/host-protocol.js'
import type { ToIntegration } from '../../integrations/host-protocol.js'
import type { UdpChannel } from '../route/socks-server.js'
import { datagramRelayOf } from './tunnel-datagrams.js'

export const TUNNEL_LIMITS = {
  /** The bytes either side may have sent that the other has not yet taken, per stream. */
  windowBytes: TUNNEL_STREAM.windowBytes,
  /** The most bytes one frame carries. */
  frameBytes: TUNNEL_STREAM.frameBytes,
  /** How long the document has to answer a `tunnel-open`. */
  openTimeoutMs: 100_000,
  /** How long bytes sent to the document may stay uncredited, with no frame from it, before the stream ends. A quiet stream owes nothing and never ends. */
  idleTimeoutMs: 120_000,
  /** How long, after the host came up, an open waits for the document to register its opener. */
  provideWaitMs: 3_000
} as const

/** One connection through the tunnel, as the loopback SOCKS5 server reads it. */
export interface TunnelConnection {
  /** The next bytes from the far end, or null once it ended. */
  read: () => Promise<Uint8Array | null>
  /** Sends bytes to the far end; resolves once the document has room for more. */
  write: (bytes: Uint8Array) => Promise<void>
  close: () => Promise<void>
}

export interface TunnelBridgeDeps {
  readonly principal: Principal
  /** Posts a plain message on the host's channel; false when it cannot be posted. */
  readonly send: (message: ToIntegration) => boolean
  /** Hands the host's main frame the port of stream `id`; false when the host has no frame to take it. */
  readonly deliver: (id: number, port: unknown) => boolean
  readonly createPortPair: () => PortPair
  readonly log?: (message: string) => void
  readonly limits?: Partial<Limits>
}

export interface TunnelBridge {
  /** Opens a stream to `host:port` through the tunnel; rejects with the code that says why it did not open. */
  openThrough: (host: string, port: number, isolation: string, signal: AbortSignal) => Promise<TunnelConnection>
  /** Opens a datagram channel through the tunnel; rejects `denied` for a document that gave no opener of datagram channels. */
  openDatagrams: (isolation: string, signal: AbortSignal) => Promise<UdpChannel>
  /** One message the document sent on its channel. Only the tunnel's are read here; the channel judges the rest. */
  receive: (data: unknown) => void
  /** Streams that are open or opening now. */
  size: () => number
  /** The host's document is open: the wait for it to register its opener starts now. Until then an open waits, however long the start takes. */
  hostOpened: () => void
  /** The host is gone: every stream and every open in progress ends. */
  close: () => void
}

type Limits = { -readonly [Name in keyof typeof TUNNEL_LIMITS]: number }

interface Offer {
  readonly bytes: Uint8Array
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
}

interface Delivery {
  readonly chunk: Uint8Array
  readonly resolve: () => void
  readonly reject: (error: unknown) => void
}

interface Relay<T = unknown> {
  readonly value: T
  /** Ends the stream; with a code, as a failure. */
  readonly stop: (code?: OrivonErrorCode) => void
}

const closedError = (): Error => fail('closed', 'the connection through the tunnel is closed')

/** What the document said when it did not open a stream: the code its opener refused with when it gave one of the spellings, and its words (cleaned and cut by `failureDetailOf`). */
export interface DocumentRefusal {
  readonly failure: OrivonErrorCode | undefined
  readonly detail: string | undefined
}

/** The error of a stream the document would not open, carrying what the document said: `notFound` or `reset` when the far end said no, `unreachable` otherwise. */
function refusedByDocument (said: DocumentRefusal): Error {
  const code = said.failure === 'notFound' || said.failure === 'reset' ? said.failure : 'unreachable'
  return Object.assign(fail(code, 'the tunnel could not open the connection'), { refusal: said })
}

/** What the document said of the stream whose opening failed with `error`; undefined for a failure that is the browser's own (the host is gone, the open timed out, there are too many streams). */
export function documentRefusalOf (error: unknown): DocumentRefusal | undefined {
  const said = (error as { refusal?: unknown } | null)?.refusal
  return typeof said === 'object' && said !== null && 'failure' in said && 'detail' in said ? said as DocumentRefusal : undefined
}

/** Bytes that structured clone copies whole: a view over a bigger buffer is copied out first, or each piece would carry its parent. */
const owned = (bytes: Uint8Array): Uint8Array => bytes.byteLength < bytes.buffer.byteLength ? bytes.slice() : bytes

/**
 * The relay of one stream over its port: bytes the loopback client sends are offered to the port's pump a frame at a time, as the
 * document returns credit, and bytes the document sends are written to a sink whose acknowledgement waits until the client has
 * taken them. Nothing here trusts the port: a frame that is not one of the four a stream may send, one for another stream, or one
 * larger than a frame ends the stream.
 */
function relayOf (id: number, port: PortLike, limits: Limits, log: (message: string) => void, onEnded: () => void): Relay<TunnelConnection> {
  const handleId = String(id)
  let ended = false
  let outboundEnded = false
  let inboundEnded = false
  let hostEnded = false
  let failure: Error | undefined
  let sent = 0
  let credited = 0
  let idle: ReturnType<typeof setTimeout> | undefined

  const offers: Offer[] = []
  let pulling: ((offer: Offer | null) => void) | undefined
  const deliveries: Delivery[] = []
  let held: Delivery | undefined
  let reading: (() => void) | undefined

  const post = (message: Parameters<PortLike['postMessage']>[0]): void => {
    try {
      port.postMessage(message)
    } catch (error) {
      log(`[tunnel] a frame could not be posted to the host: ${String(error)}`)
    }
  }

  const rearm = (): void => {
    clearTimeout(idle)
    idle = undefined
    if (ended || outboundEnded || sent - credited <= 0) return
    idle = setTimeout(() => { stop('timeout') }, limits.idleTimeoutMs)
    idle.unref?.()
  }

  const wakeReader = (): void => { const wake = reading; reading = undefined; wake?.() }

  const clientBytes = new ReadableStream<Uint8Array>({
    pull: async (controller) => {
      const offer = offers.shift() ?? await new Promise<Offer | null>((resolve) => { pulling = resolve })
      pulling = undefined
      if (offer === null) { controller.close(); return }
      controller.enqueue(offer.bytes)
      offer.resolve()
    },
    cancel: () => { for (const offer of offers.splice(0)) offer.reject(failure ?? closedError()) }
  }, { highWaterMark: 0 })

  const hostBytes = new WritableStream<Uint8Array>({
    write: async (chunk) => await new Promise<void>((resolve, reject) => {
      deliveries.push({ chunk, resolve, reject })
      wakeReader()
    }),
    close: () => { inboundEnded = true; wakeReader() },
    abort: () => { inboundEnded = true; wakeReader() }
  })

  const pump = createPortPump({
    handleId,
    readable: clientBytes,
    send: (message) => {
      if (message.kind === 'data') { sent += message.chunk.byteLength; rearm() }
      post(message)
    },
    initialCredit: limits.windowBytes,
    onStreamFailed: (code) => { stop(code) }
  })

  const sink = createPortSink({
    handleId,
    writable: hostBytes,
    send: post,
    windowBytes: limits.windowBytes,
    onSinkFailed: (code) => { stop(code) },
    onAbort: () => { stop('reset') }
  })

  function violate (reason: string): void {
    log(`[tunnel] a stream ended: ${reason}`)
    stop('invalid')
  }

  /** The document's stream finished and closed its port with everything it sent already taken: what it sent is still read. */
  function endOutbound (code?: OrivonErrorCode): void {
    if (outboundEnded) return
    outboundEnded = true
    clearTimeout(idle)
    pump.stop(code)
    for (const offer of offers.splice(0)) offer.reject(failure ?? closedError())
    pulling?.(null)
  }

  function stop (code?: OrivonErrorCode): void {
    if (ended) return
    ended = true
    clearTimeout(idle)
    if (code !== undefined) failure = fail(code, 'the connection through the tunnel ended')
    endOutbound(code)
    sink.stop(code)
    try { port.close() } catch { /* already closed */ }
    for (const delivery of [...deliveries.splice(0), ...(held === undefined ? [] : [held])]) {
      if (failure === undefined) delivery.resolve()
      else delivery.reject(failure)
    }
    held = undefined
    wakeReader()
    onEnded()
  }

  port.onMessage((raw) => {
    if (ended) return
    const message = parseRendererToBrokerMessage(raw)
    if (message === undefined) { violate('a frame a stream may not send'); return }
    if (message.kind !== 'credit' && message.kind !== 'write' && message.kind !== 'write-end' && message.kind !== 'write-abort') { violate('a frame of another kind of handle'); return }
    if (message.handleId !== handleId) { violate('a frame for another stream'); return }
    if (message.kind === 'write' && message.chunk.byteLength > limits.frameBytes) { violate('a frame larger than the size of one'); return }
    if (message.kind === 'credit') {
      credited = Math.min(sent, credited + message.bytesConsumed)
      pump.handleCredit(message)
    } else if (message.kind === 'write') {
      sink.handleWrite(message)
    } else if (message.kind === 'write-end') {
      hostEnded = true
      sink.handleEnd(message)
    } else {
      sink.handleAbort(message)
    }
    rearm()
  })
  port.onClose(() => {
    if (ended) return
    if (hostEnded) endOutbound()
    else stop('closed')
  })

  const connection: TunnelConnection = {
    async write (bytes) {
      for (let at = 0; at < bytes.byteLength; at += limits.frameBytes) {
        if (ended || outboundEnded) throw failure ?? closedError()
        const piece = owned(bytes.byteLength <= limits.frameBytes ? bytes : bytes.slice(at, at + limits.frameBytes))
        await new Promise<void>((resolve, reject) => {
          const offer: Offer = { bytes: piece, resolve, reject }
          if (pulling === undefined) { offers.push(offer); return }
          const wake = pulling
          pulling = undefined
          wake(offer)
        })
      }
    },
    async read () {
      // The caller asks again only once it has written the last chunk to its client and the client took it: that is when the document's write is acknowledged.
      held?.resolve()
      held = undefined
      for (;;) {
        const next = deliveries.shift()
        if (next !== undefined) { held = next; return next.chunk }
        if (failure !== undefined) throw failure
        if (inboundEnded || ended) return null
        await new Promise<void>((resolve) => { reading = resolve })
      }
    },
    async close () { stop() }
  }

  return { value: connection, stop }
}

interface Stream {
  readonly id: number
  readonly pair: PortPair
  state: 'opening' | 'open'
  readonly timer: ReturnType<typeof setTimeout>
  readonly signal: AbortSignal
  readonly onAbort: () => void
  /** Makes the relay over the port once the document opened, and hands the asker what it carries. */
  readonly opened: () => Relay
  readonly refused: (error: unknown) => void
  relay?: Relay
}

export function createTunnelBridge (deps: TunnelBridgeDeps): TunnelBridge {
  const limits: Limits = { ...TUNNEL_LIMITS, ...deps.limits }
  const log = deps.log ?? (() => {})
  const streams = new Map<number, Stream>()
  const waiters = new Set<() => void>()
  let began: number | undefined
  let provided = false
  let providedDatagrams = false
  let closed = false
  let nextId = 1

  /** Waits for the document to register its opener, only while the host is young (counted from when it opened): a later open finds it registered or answers `unavailable`. */
  async function awaitProvided (): Promise<void> {
    while (!closed && !provided && (began === undefined || Date.now() < began + limits.provideWaitMs)) {
      await new Promise<void>((resolve) => {
        const wake = (): void => { clearTimeout(timer); waiters.delete(wake); resolve() }
        const timer = began === undefined ? undefined : setTimeout(wake, Math.max(0, began + limits.provideWaitMs - Date.now()))
        timer?.unref?.()
        waiters.add(wake)
      })
    }
    if (closed) throw fail('unavailable', 'the tunnel is gone')
    if (!provided) throw fail('unavailable', 'the integration has not registered a tunnel opener')
  }

  function end (stream: Stream, code?: OrivonErrorCode): void {
    if (streams.get(stream.id) === stream) streams.delete(stream.id)
    clearTimeout(stream.timer)
    stream.signal.removeEventListener('abort', stream.onAbort)
    if (stream.state === 'open') stream.relay?.stop(code)
    else try { stream.pair.port1.close() } catch { /* already closed */ }
  }

  /**
   * Asks the document for one stream (`message` of the id it is given), with its port delivered first, and resolves with what
   * `relay` makes of the port once the document says it opened.
   */
  async function ask<T> (signal: AbortSignal, datagrams: boolean, message: (id: number) => ToIntegration, relay: (id: number, port: PortLike, onEnded: () => void) => Relay<T>): Promise<T> {
    if (closed) throw fail('unavailable', 'the tunnel is gone')
    if (signal.aborted) throw fail('closed', 'the connection is no longer wanted')
    await awaitProvided()
    if (closed) throw fail('unavailable', 'the tunnel is gone')
    if (signal.aborted) throw fail('closed', 'the connection is no longer wanted')
    if (datagrams && !providedDatagrams) throw fail('denied', 'the integration gave no opener of datagram channels')
    const id = nextId++
    const pair = deps.createPortPair()
    return await new Promise<T>((resolve, reject) => {
      const onAbort = (): void => { end(stream); reject(fail('closed', 'the connection is no longer wanted')) }
      const timer = setTimeout(() => { end(stream); reject(fail('timeout', 'the tunnel did not answer')) }, limits.openTimeoutMs)
      timer.unref?.()
      const stream: Stream = {
        id,
        pair,
        state: 'opening',
        timer,
        signal,
        onAbort,
        opened: () => {
          const made = relay(id, pair.port1, () => { if (streams.get(id) === stream) streams.delete(id) })
          resolve(made.value)
          return made
        },
        refused: reject
      }
      streams.set(id, stream)
      signal.addEventListener('abort', onAbort, { once: true })
      if (!deps.deliver(id, pair.port2)) { end(stream); reject(fail('unavailable', 'the host has no frame to take the stream')); return }
      if (!deps.send(message(id))) { end(stream); reject(fail('unavailable', 'the open could not be posted to the host')) }
    })
  }

  const openThrough: TunnelBridge['openThrough'] = async (host, port, isolation, signal) => await ask(signal, false,
    (id) => ({ type: 'tunnel-open', id, host, port, isolation }),
    (id, stream, onEnded) => relayOf(id, stream, limits, log, onEnded))

  const openDatagrams: TunnelBridge['openDatagrams'] = async (isolation, signal) => await ask(signal, true,
    (id) => ({ type: 'tunnel-open', id, kind: 'udp', isolation }),
    (id, stream, onEnded) => datagramRelayOf(id, stream, log, onEnded))

  function onOpened (message: { readonly id: number, readonly ok: boolean, readonly failure?: OrivonErrorCode, readonly detail?: string }): void {
    const stream = streams.get(message.id)
    if (stream === undefined || stream.state !== 'opening') {
      log(`[tunnel] ${deps.principal}: an answer to a stream that is not opening`)
      return
    }
    if (!message.ok) {
      end(stream)
      stream.refused(refusedByDocument({ failure: message.failure, detail: message.detail }))
      return
    }
    clearTimeout(stream.timer)
    stream.signal.removeEventListener('abort', stream.onAbort)
    stream.state = 'open'
    stream.relay = stream.opened()
  }

  return {
    openThrough,
    openDatagrams,
    receive (data) {
      const parsed = parseFromIntegration(data)
      if (!parsed.ok || closed) return
      const { message } = parsed
      if (message.type === 'ready' && message.tunnel === true) {
        provided = true
        providedDatagrams = message.datagrams === true
        for (const wake of [...waiters]) wake()
      } else if (message.type === 'tunnel-opened') {
        onOpened(message)
      }
    },
    size: () => streams.size,
    hostOpened () {
      if (began !== undefined || closed) return
      began = Date.now()
      for (const wake of [...waiters]) wake()
    },
    close () {
      if (closed) return
      closed = true
      for (const stream of [...streams.values()]) {
        const opening = stream.state === 'opening'
        end(stream, 'unavailable')
        if (opening) stream.refused(fail('unavailable', 'the tunnel is gone'))
      }
      for (const wake of [...waiters]) wake()
    }
  }
}
