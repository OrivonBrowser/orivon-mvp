// A request for a host the shell serves from a copy it keeps (an allowed app: its pinned files, or the verifier read live
// under a check) is handed to the shell, which answers it with the handler that app's partition uses. This is the host's
// half: it relays the request over the parent port and writes what comes back to the socket exactly as given, so the
// answer is the same whichever session asked. Flow control and the shell's half: `../../../main/verifier/README.md`.

import { timingSafeEqual } from 'node:crypto'
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from 'node:http'
import { isBrowserProof } from '../../../loader/fetch/browser-proof.js'
import { BACKGROUND_READ_HEADER, BROWSER_PROOF_HEADER, OWN_READ_HEADER, SHELL_ANSWERED_HEADER } from '../../../loader/fetch/content-root.js'
import { isOwnSiteRequest, namedPartition } from '../../../loader/fetch/own-site-request.js'
import { isHeaderPairs, MAX_RELAYS } from '../protocol.js'
import type { FromHost, HeaderPairs, RelayToHost } from '../protocol.js'
import { errorPageHeaders, renderErrorPage } from './error-pages.js'
import { isNavigation } from './page-files.js'

/** Request headers that belong to this connection or describe a body the relay does not carry, and the shell's marks that stay between the shell and this server. */
const NOT_RELAYED_REQUEST = new Set(['host', 'connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', 'content-length', OWN_READ_HEADER, BACKGROUND_READ_HEADER, BROWSER_PROOF_HEADER])

/** Response headers that belong to the connection the shell's answer was not made on, and the mark only this server may put on an answer. */
const NOT_RELAYED_RESPONSE = new Set(['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'te', 'trailer', SHELL_ANSWERED_HEADER])

/**
 * How long a relayed answer may go without a message from the shell, nor a write the socket finished, before it is cut. The
 * shell's own wait for a gateway is longer than any single step here, so this ends only an answer that was lost.
 */
export const RELAY_IDLE_MS = 5 * 60_000

export interface ShellRelayDeps {
  readonly post: (message: FromHost) => void
  /**
   * The secret a read of the shell's own carries (`loader/fetch/own-read.ts`), which this server never hands back to the shell.
   * Absent, nothing is relayed: a request could not be told from the shell's own, and a handler that reads this server would
   * be sent its own read again.
   */
  readonly ownReadToken: string | undefined
  readonly idleMs?: number
  /** Most requests held at once; further ones are answered 503. Defaults to `MAX_RELAYS`. */
  readonly limit?: number
}

interface Relayed {
  readonly res: ServerResponse
  readonly extraCsp: string
  /** What the address of a page being opened is shown as; undefined for a request that opens no page, which fails as a file does. */
  readonly shown: (() => string) | undefined
  headSent: boolean
  timer: NodeJS.Timeout | undefined
}

/** `rawHeaders` as pairs, names in lower case, without what must not cross. */
function relayedHeaders (req: IncomingMessage): HeaderPairs {
  const pairs: Array<readonly [string, string]> = []
  for (let at = 0; at + 1 < req.rawHeaders.length; at += 2) {
    const name = (req.rawHeaders[at] ?? '').toLowerCase()
    if (name !== '' && !NOT_RELAYED_REQUEST.has(name)) pairs.push([name, req.rawHeaders[at + 1] ?? ''])
  }
  return pairs
}

/** The hosts of the default-port `https:` origins in `origins`: the only ones this server could be asked for. */
function hostsOf (origins: readonly string[]): Set<string> {
  const hosts = new Set<string>()
  for (const origin of origins) {
    try {
      const parsed = new URL(origin)
      if (parsed.protocol === 'https:' && parsed.port === '' && parsed.origin === origin) hosts.add(parsed.hostname)
    } catch {
      // Not an origin: nothing is served for it.
    }
  }
  return hosts
}

export class ShellRelay {
  private served = new Set<string>()
  private readonly open = new Map<number, Relayed>()
  private nextId = 1

  constructor (private readonly deps: ShellRelayDeps) {}

  /**
   * The origins the shell now serves; only a default-port `https:` origin is a host this server could be asked for. Replaces
   * the set held.
   */
  setServed (origins: readonly string[]): void {
    this.served = hostsOf(origins)
  }

  /** Whether the shell itself made this request: it carries the run's secret, which no page is told. */
  isOwnRead (headers: IncomingHttpHeaders): boolean {
    const mark = headers[OWN_READ_HEADER]
    const token = this.deps.ownReadToken
    if (typeof mark !== 'string' || token === undefined) return false
    const given = Buffer.from(mark)
    const wanted = Buffer.from(token)
    return given.length === wanted.length && timingSafeEqual(given, wanted)
  }

  /**
   * `'background'` for a read the shell made for no tab: it is the shell's own, names no page's partition and carries `BACKGROUND_READ_HEADER` as `1`. A page's request that carries the mark is an ordinary one, as it is with a guess at the secret.
   */
  backgroundLane (headers: IncomingHttpHeaders): 'background' | undefined {
    return this.isOwnRead(headers) && namedPartition(headers) === undefined && headers[BACKGROUND_READ_HEADER] === '1' ? 'background' : undefined
  }

  /**
   * Whether the browser made this request for `host`, and not another program on this computer, which can write any header
   * Chromium writes (`loader/fetch/browser-proof.ts`). A host the shell gave no secret has nothing to tell them apart by.
   */
  fromBrowser (host: string, headers: IncomingHttpHeaders): boolean {
    const secret = this.deps.ownReadToken
    return secret === undefined || isBrowserProof(secret, host, headers[BROWSER_PROOF_HEADER])
  }

  /**
   * Whether the shell answers this request: its host is one the shell serves, the request is not a read the shell made itself,
   * and this browser made it (`fromBrowser`) for the site (`loader/fetch/own-site-request.ts`), whichever route its session takes: the shell's handler
   * checks each file, and its own reads of the network leave by that route. Anything else is answered as it always was, so no page
   * can time an allowed app's host and learn it is installed (A256).
   */
  wants (host: string, headers: IncomingHttpHeaders): boolean {
    if (this.deps.ownReadToken === undefined || !this.served.has(host) || this.isOwnRead(headers) || !this.fromBrowser(host, headers)) return false
    return isOwnSiteRequest(headers, host)
  }

  /** Hands `req` to the shell. `shown` says how the address is shown on the page a navigation nobody answers ends on. `extraCsp` goes on the answer as a policy of its own, whatever policy the shell's answer carries: what every answer this server writes says of where it came from and who may frame it. */
  relay (req: IncomingMessage, res: ServerResponse, target: URL, extraCsp: string, shown: () => string = () => target.origin): void {
    if (this.open.size >= (this.deps.limit ?? MAX_RELAYS)) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is relaying too many requests to the shell right now')
      return
    }
    const id = this.nextId++
    const state: Relayed = { res, extraCsp, shown: isNavigation(req) ? shown : undefined, headSent: false, timer: undefined }
    this.open.set(id, state)
    // The client left, or the answer is complete: only the first leaves the shell something to stop.
    res.once('close', () => {
      if (this.open.get(id) !== state) return
      this.forget(id, state)
      this.deps.post({ type: 'relay-abort', id })
    })
    this.touch(id, state)
    this.deps.post({ type: 'relay-request', id, method: req.method ?? 'GET', url: target.href, headers: relayedHeaders(req) })
  }

  /** What the shell says of a request it was handed. A message for a request that is gone (its client left) is dropped. */
  receive (message: RelayToHost): void {
    const state = this.open.get(message.id)
    if (state === undefined) return
    switch (message.type) {
      case 'relay-head': this.head(message.id, state, message.status, message.headers); break
      case 'relay-body': this.body(message.id, state, message.chunk); break
      case 'relay-end':
        if (!state.headSent) { this.fail(message.id, state, 'the shell ended its answer before it began one'); break }
        this.forget(message.id, state)
        state.res.end()
        break
      case 'relay-error':
        console.error(`[verifier] the shell could not answer a relayed request: ${message.message}`)
        this.forget(message.id, state)
        this.end(state)
        break
    }
  }

  /** Cuts every request still waiting for the shell, as the server shuts down. */
  dispose (): void {
    for (const [id, state] of [...this.open]) {
      this.forget(id, state)
      state.res.destroy()
    }
  }

  private head (id: number, state: Relayed, status: unknown, headers: unknown): void {
    if (state.headSent || typeof status !== 'number' || !Number.isInteger(status) || status < 200 || status > 599 || !isHeaderPairs(headers)) {
      this.fail(id, state, 'the shell sent an answer this server cannot write')
      return
    }
    const flat: string[] = []
    for (const [name, value] of headers) {
      if (!NOT_RELAYED_RESPONSE.has(name.toLowerCase())) flat.push(name, value)
    }
    flat.push('content-security-policy', state.extraCsp, SHELL_ANSWERED_HEADER, '1')
    try {
      state.res.writeHead(status, flat)
    } catch (error) {
      this.fail(id, state, `the shell sent headers this server cannot write: ${error instanceof Error ? error.message : String(error)}`)
      return
    }
    state.headSent = true
    this.touch(id, state)
  }

  private body (id: number, state: Relayed, chunk: unknown): void {
    if (!state.headSent || !(chunk instanceof Uint8Array)) {
      this.fail(id, state, 'the shell sent a body this server cannot write')
      return
    }
    this.touch(id, state)
    const length = chunk.byteLength
    // Written means the socket took the chunk: that is what lets the shell send the next, so what waits here is never more than its window.
    state.res.write(chunk, (error) => {
      if (error !== null && error !== undefined) return
      if (this.open.get(id) !== state) return
      this.touch(id, state)
      this.deps.post({ type: 'relay-wrote', id, bytes: length })
    })
  }

  /** Ends a request the shell has no answer for: a page being opened gets the browser's page for a site that could not be loaded, since a cut connection reads as a server that sent nothing; anything else, and an answer already begun, is cut. */
  private end (state: Relayed): void {
    if (state.shown === undefined || state.headSent || state.res.headersSent) {
      state.res.destroy()
      return
    }
    const { status, html } = renderErrorPage('unavailable', state.shown(), 'Orivon answers for this site itself, and its answer ended before it began.')
    state.res.writeHead(status, errorPageHeaders('unavailable')).end(html)
  }

  /** The answer cannot go on: the shell is told to stop, and the request ends. */
  private fail (id: number, state: Relayed, why: string): void {
    console.error(`[verifier] ${why}`)
    this.forget(id, state)
    this.deps.post({ type: 'relay-abort', id })
    this.end(state)
  }

  private forget (id: number, state: Relayed): void {
    if (state.timer !== undefined) clearTimeout(state.timer)
    state.timer = undefined
    this.open.delete(id)
  }

  private touch (id: number, state: Relayed): void {
    if (state.timer !== undefined) clearTimeout(state.timer)
    state.timer = setTimeout(() => {
      if (this.open.get(id) === state) this.fail(id, state, 'a relayed request had no word from the shell for too long')
    }, this.deps.idleMs ?? RELAY_IDLE_MS)
    state.timer.unref()
  }
}
