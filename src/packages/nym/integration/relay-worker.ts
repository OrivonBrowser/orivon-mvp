// The network of the tunnel's Worker. A Worker of an integration's page has no way out of its own: the browser gives sockets to the page
// alone and refuses what a Worker asks for itself. So the mixnet client's two ways out, `fetch` (Nym's directory) and `WebSocket` (its
// gateways), are these, and each request is carried to the page over a port (relay-page.ts), which makes it with its own. The client
// wraps each packet it sends in a `Blob`, which is this module's as well: Chromium's is kept by the browser's process, and each packet
// would go there and back before it is sent.
import { closeEvent } from './close-event.js'
import type { HeaderPairs, RelayPort, ToPage, ToWorker } from './relay-messages.js'

export interface RelayedNetwork {
  readonly fetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>
  readonly WebSocket: new (url: string | URL, protocols?: string | string[]) => EventTarget
  readonly Blob: new (parts: ReadonlyArray<ArrayBuffer | ArrayBufferView<ArrayBuffer>>) => object
}

const CONNECTING = 0
const OPEN = 1
const CLOSING = 2
const CLOSED = 3

/** The statuses a Response may hold no body with. */
const NO_BODY = new Set([101, 204, 205, 304])

interface PendingFetch {
  readonly resolve: (response: Response) => void
  readonly reject: (error: unknown) => void
}

type SocketMessage = Extract<ToWorker, { type: 'socket-opened' | 'socket-message' | 'socket-ended' }>

/** A copy of `data`: the client may hand a view of its own memory, which it writes over later. */
function copyOf (data: ArrayBuffer | ArrayBufferView<ArrayBuffer>): Uint8Array<ArrayBuffer> {
  return (ArrayBuffer.isView(data) ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength) : new Uint8Array(data)).slice()
}

/** The client's packet: the bytes it was made of, kept in this Worker. */
class Packet {
  readonly bytes: Uint8Array<ArrayBuffer>

  constructor (parts: ReadonlyArray<ArrayBuffer | ArrayBufferView<ArrayBuffer>>) {
    const copies = parts.map(copyOf)
    this.bytes = new Uint8Array(copies.reduce((total, part) => total + part.byteLength, 0))
    let at = 0
    for (const part of copies) { this.bytes.set(part, at); at += part.byteLength }
  }
}

function responseOf (message: Extract<ToWorker, { type: 'fetch-answer' }>): Response {
  const response = new Response(NO_BODY.has(message.status) ? null : message.body, { status: message.status, statusText: message.statusText, headers: message.headers })
  // A Response made by hand has no address, and the client reads it.
  Object.defineProperty(response, 'url', { value: message.url })
  return response
}

/** The `fetch` and `WebSocket` of a Worker whose requests the page at the other end of `port` makes. */
export function relayedNetwork (port: RelayPort): RelayedNetwork {
  let last = 0
  const fetches = new Map<number, PendingFetch>()
  const sockets = new Map<number, (message: SocketMessage) => void>()
  const post = (message: ToPage, transfer: Transferable[] = []): void => { port.postMessage(message, transfer) }

  port.onmessage = (event) => {
    const message = event.data as ToWorker
    if (message.type === 'fetch-answer' || message.type === 'fetch-failed') {
      const pending = fetches.get(message.id)
      fetches.delete(message.id)
      if (message.type === 'fetch-answer') pending?.resolve(responseOf(message))
      else pending?.reject(new TypeError(message.message))
      return
    }
    sockets.get(message.id)?.(message)
  }

  async function relayedFetch (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const request = new Request(input, init)
    request.signal.throwIfAborted()
    const body = request.body === null ? undefined : await request.arrayBuffer()
    request.signal.throwIfAborted()
    const id = ++last
    return await new Promise<Response>((resolve, reject) => {
      const abort = (): void => {
        fetches.delete(id)
        post({ type: 'fetch-abort', id })
        reject(request.signal.reason as Error)
      }
      const settled = (): void => { request.signal.removeEventListener('abort', abort) }
      fetches.set(id, {
        resolve: (response) => { settled(); resolve(response) },
        reject: (error) => { settled(); reject(error as Error) }
      })
      request.signal.addEventListener('abort', abort, { once: true })
      const headers: HeaderPairs = [...request.headers.entries()]
      post({ type: 'fetch', id, url: request.url, method: request.method, headers, ...(body === undefined ? {} : { body }) }, body === undefined ? [] : [body])
    })
  }

  /** A WebSocket as the client uses one: events through `addEventListener`, and binary messages as ArrayBuffers. */
  class RelayedWebSocket extends EventTarget {
    static readonly CONNECTING = CONNECTING
    static readonly OPEN = OPEN
    static readonly CLOSING = CLOSING
    static readonly CLOSED = CLOSED
    readonly url: string
    binaryType: BinaryType = 'arraybuffer'
    protocol = ''
    readyState = CONNECTING
    readonly #id = ++last

    constructor (url: string | URL, protocols: string | string[] = []) {
      super()
      this.url = String(url)
      sockets.set(this.#id, (message) => { this.#take(message) })
      post({ type: 'socket-open', id: this.#id, url: this.url, protocols: typeof protocols === 'string' ? [protocols] : protocols })
    }

    #take (message: SocketMessage): void {
      if (message.type === 'socket-opened') {
        if (this.readyState !== CONNECTING) return
        this.readyState = OPEN
        this.protocol = message.protocol
        this.dispatchEvent(new Event('open'))
      } else if (message.type === 'socket-message') {
        if (this.readyState === OPEN) this.dispatchEvent(new MessageEvent('message', { data: message.data }))
      } else {
        this.readyState = CLOSED
        sockets.delete(this.#id)
        if (message.failed) this.dispatchEvent(new Event('error'))
        this.dispatchEvent(closeEvent(message.code, message.reason, message.clean))
      }
    }

    send (data: string | ArrayBuffer | ArrayBufferView<ArrayBuffer> | Packet): void {
      if (this.readyState === CONNECTING) throw new DOMException('the socket is still connecting', 'InvalidStateError')
      if (this.readyState !== OPEN) return
      if (typeof data === 'string') { post({ type: 'socket-send', id: this.#id, data }); return }
      const bytes = copyOf(data instanceof Packet ? data.bytes : data).buffer
      post({ type: 'socket-send', id: this.#id, data: bytes }, [bytes])
    }

    close (code?: number, reason?: string): void {
      if (this.readyState === CLOSING || this.readyState === CLOSED) return
      this.readyState = CLOSING
      post({ type: 'socket-close', id: this.#id, ...(code === undefined ? {} : { code }), ...(reason === undefined ? {} : { reason }) })
    }
  }

  return { fetch: relayedFetch, WebSocket: RelayedWebSocket, Blob: Packet }
}
