// The loopback TLS server every protocol host resolves to: a `.eth` name, or
// `<name>.<scheme>.orivon` for an address. It serves only those hosts, on
// the default port, only GET and HEAD, and only bytes a gatherer verified;
// anything it cannot verify becomes an error page.

import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { isDnsLabel } from '../../resolution/dns-name.js'
import { ResolutionError, SiteFileError } from '../../resolution/records.js'
import type { GatheredFile } from '../../resolution/providers.js'
import { MAX_ADDRESS_NAME } from '../../address.js'
import type { ProtocolAddresses } from '../../address.js'
import type { ProtocolRegistry } from '../../registry.js'
import { MAX_ASSET_BYTES } from '../../../broker/policy/bundle-hash.js'
import { contentTypeFor } from '../../../loader/serve/content-type.js'
import { parseRange } from '../../../loader/serve/range.js'
import { CONTENT_ROOT_HEADER, DDOC_MISMATCH, FAILURE_HEADER, PRIORITY_BACKGROUND, PRIORITY_HEADER } from '../../../loader/fetch/content-root.js'
import { namedPartition } from '../../../loader/fetch/own-site-request.js'
import type { RunCertificate } from './certificate.js'
import { ERROR_PAGE_CSP, reloadSeconds, renderCutShortPage, renderErrorPage, renderProxyAsksPage } from './error-pages.js'
import type { GatewayOffer } from './error-pages.js'
import { CONSENT_PATH, GatewayConsent, consentKey } from '../gateway-consent.js'
import { answerConsent, gatewayOffer, offerHeaders, isDocumentLoad } from './gateway-offer.js'
import { BufferBudget, MAX_BUFFERED_BYTES } from './buffer-budget.js'
import { checkLeaf, expectedLeafOf, sliceChunks } from './leaf-check.js'
import { ReloadSchedule } from './reload-schedule.js'
import { failedLoadingContent, timedOutLoadingContent } from './sites.js'
import type { SiteSource } from './sites.js'
import { siteRedirect } from './site-redirect.js'
import type { EthPageLoad } from '../protocol.js'
import type { ShellRelay } from './shell-relay.js'
import { paceOf, routeOf } from './route-of.js'
import type { ServeRoutes } from './route-of.js'
import { FILE_RETRIES, readWithRetries } from './retry.js'
import { DIRECT_ROUTE } from '../../route-pace.js'
import type { RoutePace } from '../../route-pace.js'

/**
 * How long a buffered response's reservation may be held waiting for the
 * client to take it, counted from the first byte written to the socket.
 * Nothing here bounds how long a *read* connection may take -- only an
 * unread one, which is what spends the shared budget for nothing: 30s is
 * far past any ordinary page's own read of a same-machine loopback
 * response, and short enough that a page opening several `.eth` popups and
 * never reading any of them frees each partition's share within one such
 * page's own lifetime, rather than however long the tab stays open.
 */
export const BUFFERED_RESPONSE_DEADLINE_MS = 30_000

/** How long the oldest read of a site, among those holding a checked file as its bytes arrive, waits for room in the buffer budget with nothing in the budget moving before its file is refused: a refused script breaks the app. Time spent waiting for the file's bytes is not counted, and the reads behind it wait their turn with no limit of their own. */
const LEAF_CHECK_WAIT_MS = 10_000

/**
 * Every response says the page came from the public internet, whatever
 * loopback address served it, so a protocol's page never gains a local page's
 * reach once Chromium enforces Local Network Access (A252).
 */
const PUBLIC_ADDRESS_CSP = 'treat-as-public-address'

/** Served content, and the error page shown in its place, may be framed only by their own origin: nothing else has a reason to embed either. Chromium ignores frame-ancestors on a redirect with no body, so redirectTo does not send it. */
const FRAME_ANCESTORS_SELF_CSP = "frame-ancestors 'self'"

/** Every served-content response's CSP, whether it carries a body or answers a 304: a cached copy from before this existed must not keep revalidating under its old headers. */
const SERVED_CONTENT_CSP = `${PUBLIC_ADDRESS_CSP}; ${FRAME_ANCESTORS_SELF_CSP}`

/** A host with no port or the default one: every other port would be another origin for the same name. */
const HOST = /^([\x21-\x39\x3b-\x7e]+)(?::443)?$/

function hostOf (req: IncomingMessage, addresses: ProtocolAddresses): string | undefined {
  const host = HOST.exec(req.headers.host?.toLowerCase() ?? '')?.[1]
  if (host === undefined || !addresses.routesToVerifier(host)) return undefined
  // The name the TLS handshake was for must be the name the request is for.
  const servername = (req.socket as TLSSocket).servername
  if (typeof servername === 'string' && servername.toLowerCase() !== host) return undefined
  return host
}

/**
 * The cache this request may use, or undefined for none at all:
 * - the one the shell named for the request's top-level page;
 * - the name's own, for a request no page started (the browser's favicon
 *   fetch, the loader), which Chromium marks `Sec-Fetch-Site: none`, or one
 *   the name's own worker made, marked `same-origin`: neither mark can be
 *   forged, and the shell strips any partition a frameless request set;
 * - otherwise none: the request is served, and nothing it fetched is kept.
 */
function partitionOf (req: IncomingMessage, host: string): string | undefined {
  const named = namedPartition(req.headers)
  if (named !== undefined) return named
  const site = req.headers['sec-fetch-site']
  return site === 'none' || site === 'same-origin' ? `https://${host}` : undefined
}

/**
 * A navigation (typed, a reload, a click on a link or on Try again, a frame's own load), as the browser marks a
 * document load. A subresource is not one: it keeps a remembered failure, so a failed page's own requests do not
 * each start the mount again. A mount already running is joined, so a page of frames starts no more than one.
 */
function isNavigation (req: IncomingMessage): boolean {
  const dest = req.headers['sec-fetch-dest']
  return req.headers['sec-fetch-mode'] === 'navigate' && (dest === 'document' || dest === 'iframe' || dest === 'frame')
}

/** The path of an origin-form request target. `//x/y` would read as an authority, so it is refused, not reinterpreted. */
function pathOf (target: string | undefined, host: string): URL | undefined {
  if (target === undefined || !target.startsWith('/') || target.startsWith('//')) return undefined
  try {
    const url = new URL(target, `https://${host}`)
    // `/\other.eth/x` reads as another host to a URL parser: the address stays the request's own host.
    return url.host === host ? url : undefined
  } catch {
    return undefined
  }
}

/**
 * `servedRoot` is set only for a failure reached after the name resolved to a root: a 404 that
 * carries it says that root has no such path, where one without it may say the name has no content.
 */
function sendError (res: ServerResponse, shown: string, error: unknown, servedRoot?: string, offer?: GatewayOffer, again?: () => number | undefined, proxyAsks = false, cutShort = false): void {
  const failure = error instanceof ResolutionError ? error.failure : 'unavailable'
  const plain = error instanceof ResolutionError ? error.plain : undefined
  const detail = plain?.page ?? (error instanceof Error ? error.message : String(error))
  // What the page says in words, the log keeps as it happened, for a bug report.
  if (plain !== undefined && res.req.headers['sec-fetch-dest'] === 'document') console.error(`[verifier] a page was not loaded: ${plain.log}`)
  const retryInMs = error instanceof ResolutionError ? error.retryInMs : undefined
  // A failure that says when it passes reloads then. Content that did not arrive may arrive, so its page tries a few more
  // times (`again`); one that offers gateways only when time ran out, not when the node answered that it cannot serve it.
  const content = servedRoot !== undefined || failedLoadingContent(error)
  const passes = content && failure === 'unavailable' && !(error instanceof ResolutionError && error.lasting === true) && (offer === undefined || timedOutLoadingContent(error))
  const asks = proxyAsks ? renderProxyAsksPage(failure, shown) : undefined
  const reloadAfter = asks !== undefined ? undefined : retryInMs !== undefined ? reloadSeconds(retryInMs) : passes ? again?.() : undefined
  const cut = cutShort ? renderCutShortPage(failure, shown, detail, reloadAfter) : undefined
  const { status, html } = asks ?? cut ?? renderErrorPage(failure, shown, detail, offer, reloadAfter, error instanceof SiteFileError)
  const headers: Record<string, string> = {
    'content-type': 'text/html; charset=utf-8',
    'content-security-policy': `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}; ${FRAME_ANCESTORS_SELF_CSP}`,
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff', ...offerHeaders(offer)
  }
  if (failure === 'not-synced') headers['retry-after'] = String(reloadAfter ?? 10)
  // Only content that is itself wrong: a source that lied while none delivered the real bytes is a source problem, and says so only in the page.
  if (failure === 'unverifiable' && !(error instanceof ResolutionError && error.sourceFault)) headers[FAILURE_HEADER] = failure
  if (servedRoot !== undefined) headers[CONTENT_ROOT_HEADER] = servedRoot
  res.writeHead(status, headers).end(html)
}

/**
 * Every chunk a body yields, held as the view it already is: never copied
 * into one fresh buffer, so buffering a file some other request already
 * verified costs only the references, not another `length` bytes.
 */
async function collect (body: AsyncIterable<Uint8Array>): Promise<Uint8Array[]> {
  const chunks: Uint8Array[] = []
  for await (const chunk of body) chunks.push(chunk)
  return chunks
}

/** True once the socket can take more, false if the client went away first: a closed socket never drains. */
async function drained (res: ServerResponse): Promise<boolean> {
  return await new Promise((resolve) => {
    const settle = (writable: boolean): void => {
      res.off('drain', onDrain)
      res.off('close', onClose)
      resolve(writable)
    }
    const onDrain = (): void => { settle(true) }
    const onClose = (): void => { settle(false) }
    res.once('drain', onDrain)
    res.once('close', onClose)
  })
}

/** Writes chunks to the socket in order, waiting out backpressure between
 * them; stops early, without error, once the client is gone. Takes either
 * an already-collected array or the body's own async generator. */
async function writeChunks (res: ServerResponse, chunks: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Promise<void> {
  for await (const chunk of chunks) {
    if (res.destroyed) break
    if (!res.write(chunk) && !await drained(res)) break
  }
  res.end()
}

/**
 * `writeChunks`, but with a flat deadline on top: a client that has not
 * finished taking the response by then never gets to keep the reservation
 * `sendBody` holds for it, whatever progress it made before the deadline.
 */
async function writeBufferedChunks (res: ServerResponse, chunks: Uint8Array[], deadlineMs: number): Promise<void> {
  const timer = setTimeout(() => {
    res.destroy(new Error('the client did not finish reading this response within the deadline'))
  }, deadlineMs)
  timer.unref()
  try {
    await writeChunks(res, chunks)
  } finally {
    clearTimeout(timer)
  }
}

async function sendBody (res: ServerResponse, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, length: number, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, forInstall: boolean, plan: ReadPlan): Promise<void> {
  // An install is streamed whatever the size: it checks every byte itself and
  // refuses a short body, and it gives up on a response that sends nothing for
  // a while, which a file gathered whole from slow gateways would do.
  if (length <= MAX_BUFFERED_BYTES && !forInstall) {
    if (!budget.reserve(partition, length)) {
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return
    }
    try {
      // Read (and, in doing so, verify) the whole body before anything is
      // written, so a failure past this point is still caught below and
      // turned into an error page rather than left as a half-sent document.
      // A read that fails because nothing answered in time is made again, from the blocks already held, before it is an error page.
      const chunks = await readWithRetries(async (n) => await collect((n === 0 ? file : await reopen()).body), plan.route, plan.left, plan.retries)
      res.writeHead(status, headers)
      await writeBufferedChunks(res, chunks, bufferedResponseDeadlineMs)
    } finally {
      budget.release(partition, length)
    }
    return
  }
  // Too large to hold: stream it, and cut the connection on a failure, so
  // Content-Length tells Chromium the response is incomplete. Leaving the
  // loop early ends the body's generator, which releases its blocks.
  res.writeHead(status, headers)
  try {
    await writeChunks(res, file.body)
  } catch (error) {
    res.destroy(error instanceof Error ? error : new Error(String(error)))
  }
}

/** A file that is not the one the declared tree names: nothing of it is sent, and the answer says it was the tree that failed. */
function sendNotDeclared (res: ServerResponse, path: string): void {
  res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'content-security-policy': SERVED_CONTENT_CSP, [FAILURE_HEADER]: DDOC_MISMATCH }).end(`${path} is not the file the declared tree names`)
}

/**
 * A file whose leaf the caller named: read whole (and so verified against its address) and hashed before a byte is
 * sent. A file of any size an app may carry is held, because a leaf cannot be known from a prefix; a larger one cannot
 * be a declared file and is answered as a mismatch without being read. On a mismatch nothing of it is sent and the
 * answer says it was the declared tree that failed, which the caller treats as bad data.
 */
async function sendChecked (res: ServerResponse, host: string, target: string, expected: string, status: number, headers: Record<string, string>, file: GatheredFile, reopen: () => Promise<GatheredFile>, range: { readonly start: number, readonly end: number } | undefined, head: boolean, budget: BufferBudget, partition: string | undefined, bufferedResponseDeadlineMs: number, plan: ReadPlan): Promise<void> {
  if (file.size > MAX_ASSET_BYTES) {
    sendNotDeclared(res, target.split(/[?#]/, 1)[0] ?? target)
    return
  }
  // Held against the app's own origin, never the shared key, and taken as the bytes arrive: a large cold file must not
  // keep its whole size from the scripts the page asked for beside it.
  const key = partition ?? `https://${host}`
  const reader = budget.enter(key)
  let held = 0
  /** Every chunk of the file, or undefined once the buffer budget has no room for it. */
  const gather = async (source: GatheredFile): Promise<Uint8Array[] | undefined> => {
    const chunks: Uint8Array[] = []
    for await (const chunk of source.body) {
      if (!await budget.takeWithin(key, chunk.length, LEAF_CHECK_WAIT_MS, reader, plan.left)) return undefined
      held += chunk.length
      chunks.push(chunk)
    }
    return chunks
  }
  try {
    const chunks = await readWithRetries(async (n) => {
      // What an earlier read held is given back before the file is read again.
      budget.release(key, held)
      held = 0
      return await gather(n === 0 ? file : await reopen())
    }, plan.route, plan.left, plan.retries)
    budget.leave(key, reader)
    if (chunks === undefined) {
      if (!plan.left.aborted) console.error('[verifier] a checked file was refused for lack of room in the buffer budget of its site')
      res.writeHead(503, { 'content-type': 'text/plain', 'cache-control': 'no-store', 'retry-after': '1' }).end('the verifier is holding too many responses right now')
      return
    }
    const verdict = await checkLeaf(host, target, file.size, chunks, expected)
    if (!verdict.ok) {
      sendNotDeclared(res, verdict.path)
      return
    }
    if (head) {
      res.writeHead(status, headers).end()
      return
    }
    res.writeHead(status, headers)
    await writeBufferedChunks(res, range === undefined ? chunks : sliceChunks(chunks, range.start, range.end), bufferedResponseDeadlineMs)
  } finally {
    budget.release(key, held)
    budget.leave(key, reader)
  }
}

function redirectTo (res: ServerResponse, origin: string, path: string, search: string): void {
  res.writeHead(301, { location: `${origin}${path}${search}`, 'cache-control': 'no-store', 'content-security-policy': `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}` }).end()
}

/** Every dot-separated label a DNS label, so the text can only be one host. */
const isHostName = (name: string): boolean => name.split('.').every(isDnsLabel)

/**
 * `https://ipfs.orivon/<name>/<path>`, where a typed or linked `ipfs://` address
 * lands: redirected to the origin of the name's canonical spelling, so one
 * site has one origin however its address was written. No page runs here.
 */
function redirectToCanonical (registry: ProtocolRegistry, scheme: string, url: URL, res: ServerResponse): void {
  const [, written = '', path = '/'] = /^\/([^/]*)(\/.*)?$/.exec(url.pathname) ?? []
  const shown = `${scheme}://${written.slice(0, MAX_ADDRESS_NAME)}`
  try {
    const decoded = decodeURIComponent(written)
    // Any page can send one of these, and a protocol's parser may be slow on a long string.
    if (decoded.length > MAX_ADDRESS_NAME) throw new ResolutionError('invalid-name', `${scheme}:// names are at most ${String(MAX_ADDRESS_NAME)} characters`)
    // A top-level-domain name already has its own origin: send it straight there, never through this scheme's own resolution.
    // Only a spelling that is a host name once lowercased (nameOrigin lowercases it): encoded delimiters would otherwise end the host inside the Location.
    const named = isHostName(decoded.toLowerCase()) ? registry.addresses.nameOrigin(decoded) : undefined
    if (named !== undefined) {
      redirectTo(res, named, path, url.search)
      return
    }
    const name = registry.canonicalName(scheme, decoded)
    const origin = registry.addresses.originFor(scheme, name)
    if (origin === undefined) throw new ResolutionError('unsupported', `${scheme}://${name} is too long, or not lowercase, to be a host of its own`)
    redirectTo(res, origin, path, url.search)
  } catch (error) {
    sendError(res, shown, error instanceof URIError ? new ResolutionError('invalid-name', `${shown} is not a valid address`) : error)
  }
}

async function handle (reloads: ReloadSchedule, registry: ProtocolRegistry, sites: SiteSource, routes: ServeRoutes, consent: GatewayConsent, shell: ShellRelay | undefined, req: IncomingMessage, res: ServerResponse, budget: BufferBudget, bufferedResponseDeadlineMs: number, onEthPage?: (load: EthPageLoad) => void): Promise<void> {
  const host = hostOf(req, registry.addresses)
  if (host === undefined || (registry.addresses.servedName(host) === undefined && registry.addresses.schemeEndpoint(host) === undefined)) {
    res.writeHead(421, { 'content-type': 'text/plain' }).end("this server answers only the names and addresses Orivon's protocols serve")
    return
  }
  // A host the shell serves from a copy it keeps is the shell's to answer for its own site, with the very handler that app's partition uses, whatever the method: nothing below looks at the request.
  if (shell?.wants(host, req.headers) === true) {
    const target = pathOf(req.url, host)
    if (target === undefined) res.writeHead(400, { 'content-type': 'text/plain' }).end('not a path this server serves')
    else shell.relay(req, res, target, SERVED_CONTENT_CSP)
    return
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain' }).end('only GET and HEAD')
    return
  }
  const url = pathOf(req.url, host)
  if (url === undefined) {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('not a path this server serves')
    return
  }
  const scheme = registry.addresses.schemeEndpoint(host)
  if (scheme !== undefined) {
    redirectToCanonical(registry, scheme, url, res)
    return
  }
  if (url.pathname === CONSENT_PATH) {
    answerConsent(consent, req.headers, url, consentKey(partitionOf(req, host), routeOf(req)), res, `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}`, shell?.fromBrowser(host, req.headers))
    return
  }
  const expectedLeaf = expectedLeafOf(req.headers)
  if (expectedLeaf === 'invalid') {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('the expected leaf is not a leaf')
    return
  }
  const shown = registry.addresses.displayOrigin(`https://${host}`)
  // Whatever this request set going stops when its client leaves.
  const left = new AbortController()
  res.once('close', () => { left.abort(new Error('the client went away')) })
  let file: GatheredFile
  let root: string | undefined
  let servedByNode = false
  const partition = partitionOf(req, host)
  const loaded = ethPageWatch(onEthPage, registry.addresses, req, host, left.signal)
  const reloadKey = `${partition ?? ''} ${host}${url.pathname}`
  try {
    const { site } = await sites.get(host, partition, routeOf(req), isNavigation(req), isDocumentLoad(req))
    root = site.root.cid
    servedByNode = site.servedFrom?.kind === 'node'
    const etag = `"${root}"`
    // One install reads one root: a request naming another means the name moved on mid-load.
    const expected = req.headers[CONTENT_ROOT_HEADER]
    if (typeof expected === 'string' && expected !== root) {
      res.writeHead(409, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(`${host} now points to ${root}, not ${expected}`)
      return
    }
    // Before any file is opened: an unchanged root answers with no gateway asked.
    if (req.headers['if-none-match'] === etag) {
      loaded()
      reloads.done(reloadKey)
      res.writeHead(304, { etag, 'cache-control': 'no-cache', 'content-security-policy': SERVED_CONTENT_CSP }).end()
      return
    }
    // A page's file is read again when nothing answered. The page itself is not, since its error page offers Try again and the person's own request starts anew; nor is an install's read, which has its own way to try again.
    const plan: ReadPlan = { route: paceOf(routeOf(req), routes), left: left.signal, retries: isNavigation(req) || typeof expected === 'string' ? 0 : FILE_RETRIES }
    // A read the shell is only keeping for later gives way, at the sources, to the reads a page waits on. No page's
    // request is taken for one, whatever headers it sets.
    const behind = req.headers[PRIORITY_HEADER] === PRIORITY_BACKGROUND && shell?.isOwnRead(req.headers) === true
    file = await readWithRetries(async () => await site.open(url.pathname, undefined, left.signal, behind), plan.route, plan.left, plan.retries)
    if (file.location !== undefined) {
      loaded()
      siteRedirect(registry, res, file.status ?? 301, file.location, url.searchParams, `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}`)
      return
    }
    // A directory is served at its slash form, whether as its index.html or as a listing of its entries.
    if (file.rewritten !== true && !url.pathname.endsWith('/') && ((file.servedPath.length > 1 && file.servedPath.endsWith('/')) || (file.servedPath.endsWith('/index.html') && !url.pathname.endsWith('/index.html')))) {
      res.writeHead(301, { location: `${url.pathname}/${url.search}`, 'cache-control': 'no-cache' }).end()
      return
    }
    const common: Record<string, string> = {
      'content-type': file.contentType ?? contentTypeFor(file.servedPath),
      'x-content-type-options': 'nosniff',
      // A listing is made whole each time it is asked for, so two reads of it need not agree and no range of it is honoured.
      ...(file.listing === true ? {} : { 'accept-ranges': 'bytes' }),
      // Revalidated every time: a name can point elsewhere tomorrow, and the root CID says whether it has.
      'cache-control': 'no-cache',
      'content-security-policy': file.listing === true ? `${ERROR_PAGE_CSP}; ${SERVED_CONTENT_CSP}` : SERVED_CONTENT_CSP,
      etag,
      // A site's own 404 page still says which root has no such path, as `sendError` does: see `loader/fetch/manifest-at-root.ts`.
      ...(file.status === 404 ? { [CONTENT_ROOT_HEADER]: root } : {})
    }
    // A range asked for another version (a download resumed after the site changed) gets the whole of this one.
    const resumesAnother = req.headers['if-range'] !== undefined && req.headers['if-range'] !== etag
    const range = file.listing === true || file.status !== undefined || resumesAnother ? { kind: 'none' as const } : parseRange(req.headers.range ?? null, file.size)
    if (range.kind === 'unsatisfiable') {
      res.writeHead(416, { ...common, 'content-range': `bytes */${String(file.size)}` }).end()
      return
    }
    const reopenRange = range.kind === 'satisfiable' && expectedLeaf === undefined ? range.range : undefined
    if (reopenRange !== undefined) file = await readWithRetries(async () => await site.open(url.pathname, reopenRange, left.signal, behind), plan.route, plan.left, plan.retries)
    const reopen = async (): Promise<GatheredFile> => await site.open(url.pathname, reopenRange, left.signal, behind)
    const length = range.kind === 'satisfiable' ? range.range.end - range.range.start + 1 : file.size
    const headers: Record<string, string> = { ...common, 'content-length': String(length) }
    if (range.kind === 'satisfiable') headers['content-range'] = `bytes ${String(range.range.start)}-${String(range.range.end)}/${String(file.size)}`
    const status = file.status ?? (range.kind === 'satisfiable' ? 206 : 200)
    if (expectedLeaf !== undefined) {
      await sendChecked(res, host, req.url ?? url.pathname, expectedLeaf, status, headers, file, reopen, range.kind === 'satisfiable' ? range.range : undefined, req.method === 'HEAD', budget, partition, bufferedResponseDeadlineMs, plan)
      return
    }
    if (req.method === 'HEAD') {
      res.writeHead(status, headers).end()
      return
    }
    await sendBody(res, status, headers, file, reopen, length, budget, partition, bufferedResponseDeadlineMs, typeof expected === 'string', plan)
    // A body that was cut after its head was sent is not an opened page.
    if (!res.destroyed && res.statusCode < 400) {
      loaded()
      reloads.done(reloadKey)
    }
  } catch (error) {
    loaded(error, root !== undefined)
    if (res.headersSent) res.destroy()
    else sendError(res, shown, error, root, gatewayOffer(consent, req.headers, url, consentKey(partition, routeOf(req)), error, servedByNode, routeOf(req) !== 'direct'), isDocumentLoad(req) ? () => reloads.next(reloadKey) : undefined, routeOf(req) === 'direct' && routes.proxyAsks?.() === true, routeOf(req) === 'direct' && routes.cutShort?.() === true)
  }
}

/**
 * Tells `note` how a load of a `.eth` page ends, once: `opened` when its response went out, else the failure and whether the
 * name or its content failed. A load the person left says nothing.
 */
function ethPageWatch (note: ((load: EthPageLoad) => void) | undefined, addresses: ProtocolAddresses, req: IncomingMessage, host: string, left: AbortSignal): (error?: unknown, proven?: boolean) => void {
  if (note === undefined || !isDocumentLoad(req) || addresses.servedName(host)?.namespace !== '.eth') return () => {}
  const began = performance.now()
  let told = false
  return (error, proven) => {
    if (told || left.aborted) return
    told = true
    const ms = Math.round(performance.now() - began)
    if (error === undefined) note({ type: 'eth-page', result: 'opened', ms })
    else note({ type: 'eth-page', result: proven === true || failedLoadingContent(error) ? 'content' : 'name', failure: error instanceof ResolutionError ? error.failure : 'unavailable', ms })
  }
}

/** How a request's file is read again when nothing answered: the route's patience, whether the page that asked is still there, and how many more reads. */
interface ReadPlan {
  readonly route: RoutePace
  readonly left: AbortSignal
  readonly retries: number
}

/** `bufferedResponseDeadlineMs` defaults to `BUFFERED_RESPONSE_DEADLINE_MS`; a test shortens it rather than waiting the real deadline out. */
export function createVerifierServer (registry: ProtocolRegistry, sites: SiteSource, certificate: RunCertificate, bufferedResponseDeadlineMs: number = BUFFERED_RESPONSE_DEADLINE_MS, routes: ServeRoutes = { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE }, consent: GatewayConsent = new GatewayConsent(), shell?: ShellRelay, onEthPage?: (load: EthPageLoad) => void): Server {
  const reloads = new ReloadSchedule()
  // One budget for every request this server ever handles, not one per
  // request: it is what lets it track every partition's own share, and their combined total.
  const budget = new BufferBudget()
  return createServer({ key: certificate.keyPem, cert: certificate.certPem }, (req, res) => {
    // A rejection left unobserved would end the host process, and with it every protocol's page.
    handle(reloads, registry, sites, routes, consent, shell, req, res, budget, bufferedResponseDeadlineMs, onEthPage).catch((error: unknown) => {
      console.error('[verifier] request failed:', error)
      if (res.headersSent) res.destroy()
      else res.writeHead(500, { 'content-type': 'text/plain' }).end('the verifier failed on this request')
    })
    // No site served here has a WebSocket. A page's carries none of the shell's marks, so read as a request it would mount the name on the direct route.
  }).on('upgrade', (_request, socket) => { socket.destroy() })
}
