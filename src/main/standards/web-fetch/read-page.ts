// One read of a page: the address is judged as written, the person is asked about its website, the name is judged again by what it
// resolves to, and only then is a GET sent by the person's route. Every redirect is a new read of the same kind, bounded, so one that leads
// inside or to a website nobody was asked about is stopped before it is followed. Nothing is sent but the GET: no cookie, no credential, no
// body, no header of the caller's. The answer is cut to what the module states and carries `trust: 'untrusted'`.
import type { OrivonErrorCode } from '../../../contracts/index.js'
import type { FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import type { OwnFetch } from '../../route/own-requests.js'
import type { ReadOutcome } from './fetch-record.js'
import { ConnectedInside, ProxyInside } from './connection-watch.js'
import { MAX_PAGE_BYTES, MAX_REDIRECTS, WEB_PORTS } from './limits.js'
import { pageText, textKind } from './page-text.js'
import { checkReach, parseTarget } from './target.js'

/** What a read needs of the browser: the route it leaves by, how a name is judged on it, and the person's answer for a website. */
export interface PageHost {
  readonly fence: FenceHost
  readonly send: OwnFetch
  readonly ports?: readonly string[]
  /** Whether the caller may read the website of `url`: asks the person when nothing is known. */
  readonly allowed: (url: URL) => Promise<boolean>
  /** Whether the address the caller named may be read, once its website may: asked of the first address only, never of a redirect, which the server chose. */
  readonly first?: (url: URL) => Promise<boolean>
}

export interface PageAnswer {
  readonly url: string
  readonly status: number
  readonly contentType: string
  readonly text: string
  readonly truncated: boolean
  readonly trust: 'untrusted'
}

export interface PageRead {
  readonly answer: PageAnswer
  /** The website the page came from. */
  readonly origin: string
  /** The bytes of the page taken from the network. */
  readonly bytes: number
}

/** A read that did not end in a page: the code the caller sees, and the word the record keeps. */
export class PageFailure extends Error {
  constructor (readonly code: OrivonErrorCode, readonly outcome: ReadOutcome, readonly origin?: string) {
    super(outcome)
    this.name = 'PageFailure'
  }
}

const REDIRECTS = new Set([301, 302, 303, 307, 308])
const REQUEST_HEADERS = { accept: 'text/html, application/xhtml+xml, text/plain;q=0.9, */*;q=0.1' }
const MAX_CONTENT_TYPE = 128

/** An address wrong as written is the caller's fault; a name that leads nowhere public is not told apart from one that does not exist. */
const CODE_OF_REFUSAL: Readonly<Record<string, OrivonErrorCode>> = { 'bad-address': 'invalid', 'not-https': 'invalid', credentials: 'invalid', port: 'invalid', 'not-public': 'invalid', inside: 'unavailable', unresolved: 'unavailable' }

/** The bytes of a body up to `max`, and whether more was left. The body is cancelled either way. */
async function readBounded (body: ReadableStream<Uint8Array> | null, max: number): Promise<{ bytes: Uint8Array, cut: boolean }> {
  if (body === null) return { bytes: new Uint8Array(0), cut: false }
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  let cut = false
  try {
    for (;;) {
      const step = await reader.read()
      if (step.done) break
      const room = max - total
      if (step.value.length > room) {
        chunks.push(step.value.subarray(0, room))
        total = max
        cut = true
        break
      }
      chunks.push(step.value)
      total += step.value.length
    }
  } finally {
    await reader.cancel().catch(() => undefined)
  }
  return { bytes: Buffer.concat(chunks, total), cut }
}

const LABEL = /^[a-z0-9][a-z0-9_.:-]{0,39}$/i

/** The character set a response names: in its header, else (for markup) in a `meta` tag near the top, else UTF-8. */
function decode (bytes: Uint8Array, contentType: string, markup: boolean): string {
  const named = /charset\s*=\s*"?([^";\s]+)/i.exec(contentType)?.[1]
  const sniffed = markup && named === undefined ? /<meta[^>]+charset\s*=\s*["']?([a-z0-9_.:-]+)/i.exec(Buffer.from(bytes.subarray(0, 1024)).toString('latin1'))?.[1] : undefined
  const label = named ?? sniffed
  try {
    return new TextDecoder(label !== undefined && LABEL.test(label) ? label : 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder('utf-8').decode(bytes)
  }
}

/** A request or a body that failed: the deadline that fired, the asker leaving, or the connection. */
function lost (signal: AbortSignal, origin: string): PageFailure {
  if (!signal.aborted) return new PageFailure('unavailable', 'unreachable', origin)
  const timedOut = signal.reason instanceof Error && signal.reason.name === 'TimeoutError'
  return timedOut ? new PageFailure('timeout', 'timeout', origin) : new PageFailure('unavailable', 'cancelled', origin)
}

const mediaType = (header: string | null): string => (header ?? '').replace(/[\p{Cc}]/gu, '').trim().slice(0, MAX_CONTENT_TYPE)

async function answerOf (response: Response, url: URL): Promise<PageRead> {
  const contentType = mediaType(response.headers.get('content-type'))
  const kind = textKind(contentType)
  if (kind === undefined) {
    await response.body?.cancel().catch(() => undefined)
    return { answer: { url: url.href, status: response.status, contentType, text: '', truncated: false, trust: 'untrusted' }, origin: url.origin, bytes: 0 }
  }
  const { bytes, cut } = await readBounded(response.body, MAX_PAGE_BYTES)
  const reduced = pageText(decode(bytes, contentType, kind === 'html'), kind, url.href)
  return { answer: { url: url.href, status: response.status, contentType, text: reduced.text, truncated: cut || reduced.cut, trust: 'untrusted' }, origin: url.origin, bytes: bytes.length }
}

/** Reads the page at `first`, or throws a `PageFailure`. `signal` ends the read; a deadline that fires is a `timeout`. */
export async function readPage (first: unknown, host: PageHost, signal: AbortSignal): Promise<PageRead> {
  const ports = host.ports ?? WEB_PORTS
  let next: unknown = first
  let base: string | undefined
  let origin: string | undefined
  for (let hops = 0; ; hops++) {
    const parsed = parseTarget(next, ports, base)
    if (!parsed.ok) throw new PageFailure(CODE_OF_REFUSAL[parsed.refusal] ?? 'invalid', parsed.refusal, origin)
    const { url } = parsed
    origin = url.origin
    let allowed: boolean
    try {
      allowed = await host.allowed(url)
    } catch {
      throw lost(signal, origin)
    }
    if (!allowed) throw new PageFailure('denied', 'denied', origin)
    if (hops === 0 && host.first !== undefined) {
      let named: boolean
      try {
        named = await host.first(url)
      } catch {
        throw lost(signal, origin)
      }
      if (!named) throw new PageFailure('denied', 'address-refused', origin)
    }
    const reach = await checkReach(url, host.fence, ports)
    if (!reach.ok) throw new PageFailure(CODE_OF_REFUSAL[reach.refusal] ?? 'unavailable', reach.refusal, origin)
    let response: Response
    try {
      response = await host.send(url.href, { method: 'GET', redirect: 'manual', credentials: 'omit', cache: 'no-store', headers: REQUEST_HEADERS, signal })
    } catch (error) {
      if (error instanceof ConnectedInside || error instanceof ProxyInside) throw new PageFailure('unavailable', error.outcome, origin)
      throw lost(signal, origin)
    }
    try {
      const location = response.headers.get('location')
      if (REDIRECTS.has(response.status) && location !== null && location !== '') {
        await response.body?.cancel().catch(() => undefined)
        if (hops >= MAX_REDIRECTS) throw new PageFailure('unavailable', 'redirects', origin)
        next = location
        base = url.href
        continue
      }
      return await answerOf(response, url)
    } catch (error) {
      if (error instanceof PageFailure) throw error
      throw lost(signal, origin)
    }
  }
}
