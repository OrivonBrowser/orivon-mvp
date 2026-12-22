// The network the page lends the client through the relay (relay-page.ts): `fetch` and `WebSocket` written over `net.connectSecure`, so what
// reaches Nym's directory and gateways is chosen here and not by the page's own network. The page's own WebSocket names the page's site in
// `Origin` and both name the browser; these send the same header lines a program of its own sends, and nothing that says where the client runs.
// DESIGN.md holds the header lists. HTTP framing and the WebSocket codec are the ones the browser's routed network uses.
import type { SecureTcpSocket, SecureConnectOptions } from '../../../contracts/index.js'
import { installRoutedWire } from '../../../preload/routed/wire.js'
import type { FetchRouteTarget, RoutedSlot } from '../../../preload/routed/types.js'
import { installWebSocketFrames } from '../../../preload/routed/websocket-frames.js'
import type { WebSocketRouteTarget, WebSocketSlot } from '../../../preload/routed/websocket-types.js'
import { closeEvent } from './close-event.js'
import type { PageNetwork } from './relay-page.js'

export type ConnectSecure = (options: SecureConnectOptions) => Promise<SecureTcpSocket>

const slot = {} as Record<symbol, unknown>
installRoutedWire(true, slot as unknown as FetchRouteTarget)
installWebSocketFrames(true, slot as unknown as WebSocketRouteTarget)
const shared = slot[Symbol.for('orivon.routed-network')] as RoutedSlot & WebSocketSlot
const wire = shared.wire!
const frames = shared.webSocketFrames!

const MAX_REDIRECTS = 20
const REDIRECTS = new Set([301, 302, 303, 307, 308])
const CLOSE_LINGER_MS = 2_000

/** The codings the program's client names over `https:`. A request whose answer this page could not decode names one fewer. */
const ENCODINGS = 'br, gzip, deflate'

/** The header lines a `fetch` sends, in order, before the caller's own, which replace one of the same name. */
export const FETCH_HEADERS: ReadonlyArray<readonly [string, string]> = [
  ['connection', 'keep-alive'], ['accept', '*/*'], ['accept-language', '*'], ['sec-fetch-mode', 'cors'], ['user-agent', 'node'], ['accept-encoding', wire.acceptEncoding.includes('br') ? ENCODINGS : 'gzip, deflate']
]

/** The header lines a WebSocket's opening sends, in order; `key` is the handshake's. */
export function socketHeaders (key: string, protocols: readonly string[]): Array<[string, string]> {
  return [
    ['connection', 'upgrade'], ['upgrade', 'websocket'], ['sec-websocket-key', key], ['sec-websocket-version', '13'],
    // Offered as the program's client offers it; a server that takes it up fails the handshake, and the client picks another gateway.
    ['sec-websocket-extensions', 'permessage-deflate; client_max_window_bits'],
    ['accept', '*/*'], ['accept-language', '*'], ['sec-fetch-mode', 'websocket'], ['user-agent', 'node'], ['pragma', 'no-cache'], ['cache-control', 'no-cache'], ['accept-encoding', ENCODINGS],
    ...(protocols.length === 0 ? [] : [['sec-websocket-protocol', protocols.join(', ')] as [string, string]])
  ]
}

interface Connection {
  readonly read: () => Promise<Uint8Array | undefined>
  readonly write: (bytes: Uint8Array) => Promise<void>
  readonly close: () => void
}

async function open (connect: ConnectSecure, url: URL, signal?: AbortSignal): Promise<Connection> {
  const socket = await connect({ host: url.hostname.replace(/^\[|\]$/gu, ''), port: url.port === '' ? 443 : Number(url.port), ...(signal === undefined ? {} : { signal }) })
  const reader = socket.readable.getReader()
  const writer = socket.writable.getWriter()
  let closed = false
  return {
    read: async () => {
      const step = await reader.read()
      return step.done ? undefined : step.value
    },
    write: async (bytes) => { await writer.write(bytes) },
    close: () => {
      if (closed) return
      closed = true
      void reader.cancel().catch(() => {})
      void writer.close().catch(() => {})
      void socket.close().catch(() => {})
    }
  }
}

const headerPairs = (given: HeadersInit | undefined): Array<[string, string]> => {
  if (given === undefined) return []
  return (Array.isArray(given) ? given : Object.entries(given instanceof Headers ? Object.fromEntries(given) : given)) as Array<[string, string]>
}

function bytesBody (body: BodyInit | null | undefined): Uint8Array | undefined {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return new TextEncoder().encode(body)
  if (body instanceof ArrayBuffer) return new Uint8Array(body)
  if (ArrayBuffer.isView(body)) return new Uint8Array(body.buffer, body.byteOffset, body.byteLength)
  throw new TypeError('a request of the client carries text or bytes only')
}

/** One exchange: the whole body is read, which is all the relay asks for. */
async function exchange (connect: ConnectSecure, url: URL, method: string, own: Array<[string, string]>, body: Uint8Array | undefined, signal: AbortSignal | undefined): Promise<{ status: number, statusText: string, headers: Array<[string, string]>, body: Uint8Array }> {
  const connection = await open(connect, url, signal)
  const abort = (): void => { connection.close() }
  signal?.addEventListener('abort', abort, { once: true })
  try {
    signal?.throwIfAborted()
    const named = new Set(own.map(([name]) => name.toLowerCase()))
    const headers: Array<[string, string]> = [['host', url.host], ...FETCH_HEADERS.filter(([name]) => !named.has(name)).map(([name, value]) => [name, value] as [string, string]), ...own.filter(([name]) => name.toLowerCase() !== 'host')]
    await connection.write(wire.requestHead(method, url, headers, body === undefined ? undefined : { bytes: body as Uint8Array<ArrayBuffer>, type: undefined }))
    if (body !== undefined) await connection.write(body)
    const head = await wire.readHead(connection.read, new Uint8Array(0))
    const parts: Uint8Array[] = []
    const framer = wire.framer(head)
    const noBody = method === 'HEAD' || head.status === 204 || head.status === 304
    let chunk: Uint8Array | undefined = head.rest
    while (!noBody && !framer.done) {
      if (chunk !== undefined && chunk.byteLength > 0) parts.push(...framer.feed(chunk))
      if (framer.done) break
      chunk = await connection.read()
      if (chunk === undefined) {
        if (!framer.endsAtClose) throw wire.networkError('the answer is cut short')
        break
      }
    }
    // An abort closes the connection under the read, which then ends as the answer does.
    signal?.throwIfAborted()
    const coding = wire.headerValue(head.headers, 'content-encoding')
    let whole = new Uint8Array(await new Blob(parts as Array<Uint8Array<ArrayBuffer>>).arrayBuffer())
    if (coding !== undefined && whole.byteLength > 0) whole = new Uint8Array(await new Response(wire.decode(new Blob([whole]).stream(), coding)).arrayBuffer())
    return { status: head.status, statusText: head.statusText, headers: head.headers, body: whole }
  } catch (error) {
    // What an aborted request says is why it was aborted, not that its connection closed.
    signal?.throwIfAborted()
    throw error
  } finally {
    signal?.removeEventListener('abort', abort)
    connection.close()
  }
}

function fetchOver (connect: ConnectSecure): typeof fetch {
  return async (input, init) => {
    let url = new URL(String(input))
    let method = (init?.method ?? 'GET').toUpperCase()
    let body = bytesBody(init?.body)
    const signal = init?.signal ?? undefined
    const own = headerPairs(init?.headers)
    for (let followed = 0; ; followed += 1) {
      if (url.protocol !== 'https:') throw new TypeError('the client may fetch https addresses only')
      signal?.throwIfAborted()
      const answer = await exchange(connect, url, method, own, body, signal)
      const location = wire.headerValue(answer.headers, 'location')
      if (REDIRECTS.has(answer.status) && location !== undefined) {
        if (followed === MAX_REDIRECTS) throw new TypeError('too many redirects')
        if (answer.status === 303 || ((answer.status === 301 || answer.status === 302) && method === 'POST')) { method = 'GET'; body = undefined }
        url = new URL(location, url)
        continue
      }
      const headers = new Headers()
      for (const [name, value] of answer.headers) try { headers.append(name, value) } catch { /* a malformed header of the server is left out */ }
      const response = new Response([101, 204, 205, 304].includes(answer.status) ? null : answer.body as Uint8Array<ArrayBuffer>, { status: answer.status, statusText: answer.statusText, headers })
      Object.defineProperty(response, 'url', { value: url.href })
      return response
    }
  }
}

function webSocketOver (connect: ConnectSecure): typeof WebSocket {
  class PageSocket extends EventTarget {
    binaryType: BinaryType = 'arraybuffer'
    protocol = ''
    #state: 'connecting' | 'open' | 'closing' | 'closed' = 'connecting'
    #connection: Connection | undefined
    #sending: Promise<void> = Promise.resolve()
    #closeSent = false
    #closeReceived: { code: number, reason: string } | undefined
    readonly #abort = new AbortController()

    constructor (address: string | URL, protocols: string | string[] = []) {
      super()
      const url = new URL(String(address))
      if (url.protocol !== 'wss:') throw new DOMException('the client may open wss addresses only', 'SyntaxError')
      url.protocol = 'https:'
      void this.#run(url, typeof protocols === 'string' ? [protocols] : protocols)
    }

    #end (code: number, reason: string, clean: boolean, failed: boolean): void {
      if (this.#state === 'closed') return
      this.#state = 'closed'
      this.#connection?.close()
      if (failed) this.dispatchEvent(new Event('error'))
      this.dispatchEvent(closeEvent(code, reason, clean))
    }

    #write (opcode: number, payload: Uint8Array): void {
      const pieces = frames.encode(opcode, payload)
      this.#sending = this.#sending.then(async () => { for (const piece of pieces) await this.#connection?.write(piece) }).catch(() => {})
    }

    #sendClose (code: number | undefined, reason: string): void {
      if (this.#closeSent) return
      this.#closeSent = true
      this.#write(frames.opcodes.close, frames.closePayload(code, new TextEncoder().encode(reason)))
    }

    async #run (url: URL, protocols: string[]): Promise<void> {
      let rest: Uint8Array
      let connection: Connection
      try {
        connection = await open(connect, url, this.#abort.signal)
        this.#connection = connection
        if (this.#state !== 'connecting') throw new Error('closed while connecting')
        const key = frames.key()
        await connection.write(wire.requestHead('GET', url, [['host', url.host], ...socketHeaders(key, protocols)], undefined))
        const head = await wire.readHead(connection.read, new Uint8Array(0))
        this.protocol = await frames.checkHandshake(head, key, protocols)
        rest = head.rest
      } catch {
        this.#end(1006, '', false, true)
        return
      }
      if (this.#state !== 'connecting') { connection.close(); return }
      this.#state = 'open'
      this.dispatchEvent(new Event('open'))
      const parser = frames.parser()
      let chunk: Uint8Array | undefined = rest
      try {
        for (;;) {
          if (chunk === undefined) chunk = await connection.read()
          if (chunk === undefined) break
          for (const item of chunk.byteLength === 0 ? [] : parser.feed(chunk)) {
            if (this.#closeReceived !== undefined) break
            if (item.kind === 'text' || item.kind === 'binary') {
              if (this.#state !== 'open') continue
              const data = item.kind === 'text' ? item.data : item.data.slice().buffer
              this.dispatchEvent(new MessageEvent('message', { data }))
            } else if (item.kind === 'ping') {
              if (!this.#closeSent) this.#write(frames.opcodes.pong, item.data)
            } else if (item.kind === 'close') {
              this.#closeReceived = { code: item.code, reason: item.reason }
              this.#state = 'closing'
              this.#sendClose(item.code === 1005 ? undefined : item.code, '')
              // The server ends the connection first; one that never does is dropped here.
              setTimeout(() => { connection.close() }, CLOSE_LINGER_MS)
            }
          }
          chunk = undefined
        }
      } catch {
        // A broken frame or a dropped connection is an abnormal closure, reported below.
      }
      const closed = this.#closeReceived
      if (closed !== undefined && this.#closeSent) this.#end(closed.code, closed.reason, true, false)
      else this.#end(1006, '', false, false)
    }

    send (data: string | ArrayBuffer | ArrayBufferView<ArrayBuffer>): void {
      if (this.#state === 'connecting') throw new DOMException('the socket is still connecting', 'InvalidStateError')
      if (this.#state !== 'open') return
      if (typeof data === 'string') { this.#write(frames.opcodes.text, new TextEncoder().encode(data)); return }
      this.#write(frames.opcodes.binary, ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data))
    }

    close (code?: number, reason = ''): void {
      if (this.#state === 'closing' || this.#state === 'closed') return
      if (this.#state === 'connecting') {
        this.#abort.abort()
        this.#connection?.close()
        this.#end(1006, '', false, true)
        return
      }
      this.#state = 'closing'
      this.#sendClose(code, reason)
      const connection = this.#connection
      setTimeout(() => { connection?.close() }, CLOSE_LINGER_MS)
    }
  }
  return PageSocket as unknown as typeof WebSocket
}

/** The `fetch` and `WebSocket` the relay uses, over `connect`. */
export function pageNetwork (connect: ConnectSecure): PageNetwork {
  return { fetch: fetchOver(connect), WebSocket: webSocketOver(connect) }
}
