// The one function handed to `contextBridge.executeInMainWorld` that stands the network of an integration's host. SERIALISED
// (Function.prototype.toString) and re-evaluated fresh in the main world, so every helper it needs is declared INSIDE its own body: no
// free variables, no imports. It leaves two things on `target`, both read in the same synchronous preload turn and removed, so no
// script of the page gets a turn while they exist: `orivon.integration-net`, which `installHostApi` takes as `orivonIntegration.net`, and
// `orivon.integration-router`, which `installHostApi` takes as `orivonIntegration.router`, and `orivon.internal-net`, the dialling path the routed fetch, XMLHttpRequest, EventSource and WebSocket installers read (src/preload/routed/).
// The stream builders are the ones a page's `orivon.net` uses, taken from the slot `installStreamBuilders` left. In the host of a tunnel
// integration it leaves a third, `orivon.integration-tunnel`, which `installHostApi` takes as `orivonIntegration.provideTunnel`: the
// page's openers and the streams they return stay in this world, and what crosses to the isolated side is the bytes of a socket or
// the datagrams of one.
import type { OrivonErrorCode } from '../contracts/errors.js'
import type { HostNetBridge } from './integration-host-net.js'
import type { MakeStreamBuilders } from './surface/main-world-streams.js'
import type { OrivonLimits } from './surface/main-world-bridges.js'

export function installHostNet (
  bridge: HostNetBridge,
  limits: OrivonLimits,
  target: object = typeof window === 'undefined' ? {} : window
): void {
  /** A real `Error`, as the platform's own refusals are: the bridge copies an Error without its own properties. */
  function toOrivonError (code: OrivonErrorCode, options: { message?: string, platformCode?: string } = {}): Error & { code: OrivonErrorCode, platformCode?: string } {
    const { message = `orivon: ${code}`, platformCode } = options
    const error = new Error(message) as Error & { code: OrivonErrorCode, platformCode?: string }
    error.name = 'OrivonError'
    error.code = code
    if (platformCode !== undefined) error.platformCode = platformCode
    return error
  }
  /** Rebuilds a real `Error` from a bridge rejection; one that does not look like ours (no string message and code) passes through. */
  async function callRevived<T> (promise: Promise<T>): Promise<T> {
    try {
      return await promise
    } catch (error) {
      if (typeof error !== 'object' || error === null) throw error
      const candidate = error as { name?: unknown, message?: unknown, code?: unknown, platformCode?: unknown }
      if (typeof candidate.message !== 'string' || typeof candidate.code !== 'string') throw error
      const revived = new Error(candidate.message) as Error & { code: string, platformCode?: string }
      revived.name = typeof candidate.name === 'string' ? candidate.name : 'OrivonError'
      revived.code = candidate.code
      if (typeof candidate.platformCode === 'string') revived.platformCode = candidate.platformCode
      throw revived
    }
  }
  function pageClosed (closed: Promise<void>): Promise<void> {
    const revived = callRevived(closed)
    revived.catch(() => {})
    return revived
  }

  const streamsKey = Symbol.for('orivon.stream-builders')
  const make = Reflect.getOwnPropertyDescriptor(target, streamsKey)?.value as MakeStreamBuilders | undefined
  Reflect.deleteProperty(target, streamsKey)
  if (typeof make !== 'function') throw new Error('orivon: the stream builders are unavailable in this host')
  const streams = make({ toOrivonError, callRevived, pageClosed }, limits)

  // An AbortSignal cannot cross the bridge, so the isolated side gets a function registering its cancel instead.
  async function dial (open: (rest: never, onAbandon?: (listener: () => void) => void) => Promise<unknown>, opts: unknown): Promise<unknown> {
    const { signal, ...rest } = (typeof opts === 'object' && opts !== null ? opts : {}) as { signal?: unknown }
    if (signal !== undefined && !(signal instanceof AbortSignal)) throw toOrivonError('invalid', { message: 'orivon: signal must be an AbortSignal' })
    if (signal?.aborted === true) throw toOrivonError('closed', { message: 'orivon: the connection attempt was aborted before it began' })
    let hook = (): void => {}
    const onAbandon = signal === undefined ? undefined : (listener: () => void): void => { hook = () => { listener() }; signal.addEventListener('abort', hook, { once: true }) }
    try {
      return streams.buildSocket(await callRevived(open(rest as never, onAbandon)) as Parameters<typeof streams.buildSocket>[0])
    } finally {
      signal?.removeEventListener('abort', hook)
    }
  }
  const connect = async (opts: unknown): Promise<unknown> => await dial(bridge.netConnect as never, opts)
  const connectSecure = async (opts: unknown): Promise<unknown> => await dial(bridge.netConnectSecure as never, opts)
  const lookup = async (opts: unknown): Promise<unknown> => await callRevived(bridge.netLookup(opts as { hostname: string }))
  // A listener and a datagram socket are built as a page's are (the builders are the same), and refused as a page's are: by the broker, which
  // answers by the grants this integration holds, so a host that holds none gets the `denied` a site gets.
  const udpBind = async (opts: unknown): Promise<unknown> => streams.buildUdpSocket(await callRevived(bridge.netUdpBind(opts as { port: number })))
  const listen = async (opts: unknown): Promise<unknown> => streams.buildServer(await callRevived(bridge.netListen(opts as { port: number })))
  const listenSecure = async (opts: unknown): Promise<unknown> => streams.buildServer(await callRevived(bridge.netListenSecure(opts as Parameters<HostNetBridge['netListenSecure']>[0])))

  /** What an opener that threw told: the code and message it carried when they are text, as the page set them, and nothing when reading them throws. The isolated world cleans and cuts them before they leave. */
  function refusalOf (error: unknown): { code?: string, words?: string } {
    try {
      const candidate = error as { code?: unknown, message?: unknown } | null
      const code = candidate?.code
      const message = candidate?.message
      return { ...(typeof code === 'string' ? { code: code.slice(0, 64) } : {}), ...(typeof message === 'string' ? { words: message.slice(0, 4096) } : {}) }
    } catch {
      return {}
    }
  }

  /** A real `Error` from what the bridge threw: a plain object carrying the code. */
  function revive (error: unknown): Error {
    let code = 'invalid'
    let message = 'the browser could not do this'
    try {
      const candidate = error as { code?: unknown, message?: unknown } | null
      if (typeof candidate?.code === 'string') code = candidate.code
      if (typeof candidate?.message === 'string') message = candidate.message
    } catch { /* a getter that throws leaves the fallback */ }
    const revived = new Error(message) as Error & { code: string }
    revived.name = 'OrivonError'
    revived.code = code
    return revived
  }

  const tunnel = bridge.tunnel
  if (tunnel !== undefined) {
    const provideTunnel = (open: unknown, datagrams?: unknown): void => {
      if (typeof open !== 'function') throw toOrivonError('invalid', { message: 'provideTunnel takes a function that opens a stream' })
      if (datagrams !== undefined && (typeof datagrams !== 'function' || !tunnel.datagrams)) throw toOrivonError('invalid', { message: 'provideTunnel takes a second function, which opens a datagram channel, only for an entry whose kinds hold udp' })
      const opener = open as (target: unknown) => Promise<unknown>
      /** Asks the page for one stream with `ask`, and tells `opened` how it went: the stream when both ends are there, undefined (and the refusal told) when not. */
      const take = async (ask: () => Promise<unknown>, gone: () => boolean, opened: (ok: boolean, code?: unknown, words?: unknown) => void): Promise<{ readable: ReadableStream, writable: WritableStream } | undefined> => {
        let stream = null as { readable?: unknown, writable?: unknown } | null
        let refused: { code?: string, words?: string } | undefined
        try {
          stream = await ask() as { readable?: unknown, writable?: unknown } | null
        } catch (error) {
          refused = refusalOf(error)
        }
        const readable = stream?.readable
        const writable = stream?.writable
        if (gone() || !(readable instanceof ReadableStream) || !(writable instanceof WritableStream)) {
          // A stream that came too late is cancelled, so the tunnel does not keep a connection nobody holds.
          if (readable instanceof ReadableStream) readable.cancel().catch(() => {})
          if (writable instanceof WritableStream) writable.abort().catch(() => {})
          const told = refused ?? (gone() ? {} : { words: 'the opener returned no stream' })
          opened(false, told.code, told.words)
          return undefined
        }
        opened(true)
        return { readable, writable }
      }
      /** One connection: opens the page's stream over the browser's socket, then pipes the two together until either ends. */
      const run = async (socket: Parameters<typeof streams.buildSocket>[0], target: { host: string, port: number, isolation: string }, opened: (ok: boolean, code?: unknown, words?: unknown) => void): Promise<void> => {
        const tcp = streams.buildSocket(socket) as { readable: ReadableStream<Uint8Array>, writable: WritableStream<Uint8Array>, closed: Promise<void>, close: () => Promise<void> }
        let released: Promise<void> | undefined
        const release = async (): Promise<void> => { released ??= tcp.close().catch(() => {}); await released }
        let gone = false
        tcp.closed.then(() => { gone = true }, () => { gone = true })
        const stream = await take(async () => await opener(Object.freeze({ host: target.host, port: target.port, isolation: target.isolation })), () => gone, opened)
        if (stream === undefined) { await release(); return }
        const toIntegration = tcp.readable.pipeTo(stream.writable)
        const toBrowser = (stream.readable as ReadableStream<Uint8Array>).pipeTo(tcp.writable)
        // One side failing ends the other: the socket's close errors the writable, which cancels the page's readable.
        toIntegration.catch(() => { release().catch(() => {}) })
        toBrowser.catch(() => { release().catch(() => {}) })
        await Promise.allSettled([toIntegration, toBrowser])
        await release()
      }
      /** One datagram channel, piped the same way: a datagram carries its own far end both ways. */
      const runDatagrams = async (socket: Parameters<typeof streams.buildUdpSocket>[0], target: { isolation: string }, opened: (ok: boolean, code?: unknown, words?: unknown) => void): Promise<void> => {
        type Sent = { data: Uint8Array, address: string, port: number, family: 'IPv4' | 'IPv6' }
        const udp = streams.buildUdpSocket(socket) as unknown as { readable: ReadableStream<Sent>, writable: WritableStream<Sent>, closed: Promise<void>, close: () => Promise<void> }
        let released: Promise<void> | undefined
        const release = async (): Promise<void> => { released ??= udp.close().catch(() => {}); await released }
        const ending = new AbortController()
        let gone = false
        // The browser's end of the channel ends both pipes: nothing else ends a channel whose far end stays quiet.
        const over = (): void => { gone = true; ending.abort() }
        udp.closed.then(over, over)
        const stream = await take(async () => await (datagrams as (target: unknown) => Promise<unknown>)(Object.freeze({ isolation: target.isolation })), () => gone, opened)
        if (stream === undefined) { await release(); return }
        const plain = new TransformStream<Sent, { data: Uint8Array, address: string, port: number }>({
          transform: (datagram, controller) => { controller.enqueue({ data: datagram.data, address: datagram.address, port: datagram.port }) }
        })
        const toIntegration = udp.readable.pipeThrough(plain, { signal: ending.signal }).pipeTo(stream.writable, { signal: ending.signal })
        const toBrowser = (stream.readable as ReadableStream<Sent>).pipeTo(udp.writable, { signal: ending.signal })
        // Either side ending ends the channel.
        toIntegration.then(release, release).catch(() => {})
        toBrowser.then(release, release).catch(() => {})
        await Promise.allSettled([toIntegration, toBrowser])
        await release()
      }
      try {
        tunnel.provide(run as never, datagrams === undefined ? undefined : runDatagrams as never)
      } catch (error) {
        throw revive(error)
      }
    }
    Reflect.defineProperty(target, Symbol.for('orivon.integration-tunnel'), { value: provideTunnel, writable: false, configurable: true, enumerable: false })
  }

  // The router ports (`orivonIntegration.router`): the answers are plain data, and a refusal is revived as a real `Error` with its code.
  const routerOpen = async (port: unknown): Promise<unknown> => await callRevived(bridge.routerOpen(port as number))
  const routerClose = async (port: unknown): Promise<void> => { await callRevived(bridge.routerClose(port as number)) }
  const router = Object.freeze({ open: routerOpen, close: routerClose })
  Reflect.defineProperty(target, Symbol.for('orivon.integration-router'), { value: router, writable: false, configurable: true, enumerable: false })

  const net = Object.freeze({ connect, connectSecure, udpBind, listen, listenSecure, lookup })
  Reflect.defineProperty(target, Symbol.for('orivon.integration-net'), { value: net, writable: false, configurable: true, enumerable: false })
  // The routed installers dial through this and nothing else. The host's document is the integration's own code, which holds `net`
  // itself, so there is no other script in the document whose call needs telling apart: a caller check would refuse nothing.
  Reflect.defineProperty(target, Symbol.for('orivon.internal-net'), {
    value: Object.freeze({ connect, connectSecure, callerIsPage: () => true }),
    writable: false, configurable: true, enumerable: false
  })
}
