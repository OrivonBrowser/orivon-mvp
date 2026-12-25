// A `fetch` for the node's own API over the page's own TCP connection. The browser keeps every page away from a port an integration's listener holds (`src/main/sessions/local-node-port-gate.ts`),
// and the node's API port is one, so the page reaches its node as it reaches any socket: through `orivonIntegration.net`, under the grants the person gave the package. The one place the page speaks
// HTTP itself. One request for each connection (`Connection: close`), a response read whole up to a bound, no redirect followed. Pure over the `connect` it is given.
import type { ConnectOptions, TcpSocket } from '../../../contracts/index.js'

/** The most bytes of a response's head and of its body that are read. The node's answers are a reference, a list of batches or one chunk. */
export const MAX_HEAD_BYTES = 16 * 1024
export const MAX_BODY_BYTES = 1_048_576
/** A request's body goes out in pieces of this size, so the connection's window is waited for between them. */
export const SEND_PIECE_BYTES = 64 * 1024

export type Connect = (options: ConnectOptions) => Promise<TcpSocket>
export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

const ENCODER = new TextEncoder()
const DECODER = new TextDecoder('latin1')

function indexOfHeadEnd (bytes: Uint8Array): number {
  for (let at = 0; at + 3 < bytes.length; at += 1) if (bytes[at] === 13 && bytes[at + 1] === 10 && bytes[at + 2] === 13 && bytes[at + 3] === 10) return at
  return -1
}

function joined (parts: readonly Uint8Array[], size: number): Uint8Array {
  const whole = new Uint8Array(size)
  let at = 0
  for (const part of parts) { whole.set(part, at); at += part.byteLength }
  return whole
}

/** Reads a chunked body; undefined when it is not well formed or is cut short. */
function unchunked (bytes: Uint8Array): Uint8Array | undefined {
  const parts: Uint8Array[] = []
  let size = 0
  let at = 0
  for (;;) {
    let end = at
    while (end + 1 < bytes.length && !(bytes[end] === 13 && bytes[end + 1] === 10)) end += 1
    if (end + 1 >= bytes.length) return undefined
    const length = Number.parseInt(DECODER.decode(bytes.subarray(at, end)).split(';')[0]?.trim() ?? '', 16)
    if (!Number.isInteger(length) || length < 0) return undefined
    at = end + 2
    if (length === 0) return joined(parts, size)
    if (at + length > bytes.length) return undefined
    parts.push(bytes.subarray(at, at + length))
    size += length
    at += length + 2
  }
}

/** The bytes of a request body the node API is sent: text or bytes, nothing else. */
function bodyBytes (body: BodyInit | null | undefined): Uint8Array | undefined {
  if (body === undefined || body === null) return undefined
  if (typeof body === 'string') return ENCODER.encode(body)
  if (body instanceof Uint8Array) return body
  throw new Error('a request of the page carries text or bytes only')
}

/** Whether an address is one this `fetch` reaches: it makes no TLS connection, so no https one. */
export const reachesAddress = (address: string): boolean => !address.startsWith('https:')

export function createTcpFetch (connect: Connect): Fetch {
  return async (input, init) => {
    const url = new URL(input)
    if (url.protocol !== 'http:') throw new Error('only an http address is reached over a connection of the page')
    const signal = init?.signal ?? undefined
    // What is wrong with the request is found before a connection is made, so nothing is sent for it.
    const headers = new Headers(init?.headers)
    const body = bodyBytes(init?.body)
    const method = init?.method ?? 'GET'
    if (!/^[A-Z]+$/u.test(method)) throw new Error('a request of the page names its method in capital letters')
    const lines = [`${method} ${url.pathname}${url.search} HTTP/1.1`, `Host: ${url.host}`, 'Connection: close', ...(body === undefined ? [] : [`Content-Length: ${String(body.byteLength)}`])]
    for (const [name, value] of headers.entries()) if (!/^(host|connection|content-length|transfer-encoding)$/iu.test(name)) lines.push(`${name}: ${value}`)
    const socket = await connect({ host: url.hostname.replace(/^\[|\]$/gu, ''), port: url.port === '' ? 80 : Number(url.port), ...(signal !== undefined && { signal }) })
    const reader = socket.readable.getReader()
    const writer = socket.writable.getWriter()
    const close = (): void => { void reader.cancel().catch(() => undefined); void writer.close().catch(() => undefined); void socket.close().catch(() => undefined) }
    const stopIfAborted = (): void => { if (signal?.aborted === true) throw signal.reason }
    signal?.addEventListener('abort', close, { once: true })
    try {
      // A signal that fired while the connection was being made never calls the listener above.
      stopIfAborted()
      await writer.write(ENCODER.encode(`${lines.join('\r\n')}\r\n\r\n`))
      if (body !== undefined) for (let at = 0; at < body.byteLength; at += SEND_PIECE_BYTES) await writer.write(body.subarray(at, at + SEND_PIECE_BYTES))
      const parts: Uint8Array[] = []
      let size = 0
      let head = -1
      for (;;) {
        const step = await reader.read()
        if (step.done) break
        parts.push(step.value)
        size += step.value.byteLength
        if (size > MAX_HEAD_BYTES + MAX_BODY_BYTES) throw new Error('the answer is too long')
        if (head < 0) {
          head = indexOfHeadEnd(joined(parts, size))
          if (head < 0 && size > MAX_HEAD_BYTES) throw new Error('the answer has no end of its head')
        }
      }
      // An abort closes the connection under the pending read, which then ends as the end of the answer does: what came is not the whole answer.
      stopIfAborted()
      const whole = joined(parts, size)
      head = indexOfHeadEnd(whole)
      if (head < 0) throw new Error('the answer is cut short')
      const [status, ...fields] = DECODER.decode(whole.subarray(0, head)).split('\r\n')
      const code = /^HTTP\/1\.[01] (\d{3})/u.exec(status ?? '')?.[1]
      if (code === undefined) throw new Error('the answer is not HTTP')
      const received = new Headers()
      for (const field of fields) {
        const colon = field.indexOf(':')
        if (colon > 0) received.append(field.slice(0, colon).trim(), field.slice(colon + 1).trim())
      }
      if (Number(code) < 200) throw new Error('the answer is an interim one, not the answer')
      const noBody = [204, 205, 304].includes(Number(code)) || method === 'HEAD'
      const rest = whole.subarray(head + 4)
      const length = received.get('content-length') ?? ''
      let content: Uint8Array | undefined
      if (/chunked/iu.test(received.get('transfer-encoding') ?? '')) content = unchunked(rest)
      // Without a declared length the answer runs to the end of the connection; with one, fewer bytes than it names is a cut answer and any more are not the answer's.
      else if (noBody || !/^\d+$/u.test(length)) content = rest
      else content = rest.byteLength < Number(length) ? undefined : rest.subarray(0, Number(length))
      if (content === undefined) throw new Error('the answer is cut short')
      return new Response(noBody ? null : new Uint8Array(content), { status: Number(code), headers: received })
    } finally {
      signal?.removeEventListener('abort', close)
      close()
    }
  }
}
