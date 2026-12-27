// The loopback TLS server every protocol host resolves to: a `.eth` name, or
// `<name>.<scheme>.orivon` for an address. It serves only those hosts, on
// the default port, only GET and HEAD, and only bytes a gatherer verified;
// anything it cannot verify becomes an error page.

import { createServer } from 'node:https'
import type { Server } from 'node:https'
import type { IncomingMessage, ServerResponse } from 'node:http'
import type { TLSSocket } from 'node:tls'
import { isDnsLabel } from '../../resolution/dns-name.js'
import { loadedUnderOf } from '../../resolution/loaded-under.js'
import { rowNameOf } from '../../resolution/load-order.js'
import type { InstalledRows } from '../../resolution/load-order.js'
import { MAX_STEP_BY, openFile, openStep } from '../../resolution/progress.js'
import type { FileHandle, LoadProgress, LoadStep, StepHandle, StepReport } from '../../resolution/progress.js'
import { bytesText } from '../../resolution/progress-words.js'
import { IDENTITY_TEXT, RecordsNotLoaded, ResolutionError, SourceHeld, pinnedRootId } from '../../resolution/records.js'
import type { GatheredFile, GatherRange, ServedFrom } from '../../resolution/providers.js'
import { MAX_ADDRESS_NAME } from '../../address.js'
import { integrationLabel } from '../../scheme-claims.js'
import type { SchemeClaim } from '../../scheme-claims.js'
import type { ProtocolAddresses } from '../../address.js'
import type { ProtocolRegistry } from '../../registry.js'
import { contentTypeFor } from '../../../loader/serve/content-type.js'
import { parseRange } from '../../../loader/serve/range.js'
import { CHECKED_BY_HEADER, CONTENT_ROOT_HEADER, FETCH_READ_HEADER, LOADED_UNDER_HEADER, PARTITION_HEADER, PRIORITY_BACKGROUND, PRIORITY_HEADER, SERVICE_WORKER_HEADER } from '../../../loader/fetch/content-root.js'
import { namedPartition } from '../../../loader/fetch/own-site-request.js'
import type { RunCertificate } from './certificate.js'
import { ERROR_PAGE_CSP, errorPageHeaders, reloadSeconds, renderErrorPage, renderProxyAsksPage } from './error-pages.js'
import { NoIntegrationNow, OpensOnlyFrom } from '../scheme-answerer.js'
import { renderOpensOnlyFrom } from './opens-only-page.js'
import { originOfAddress } from './scheme-endpoint.js'
import type { CanonicalOf } from './scheme-endpoint.js'
import { entityTagOf, missingUnder, notModifiedHeaders, withAnswerHeaders, taggedRootOf, movedRefusal, versionAsked } from './answer-headers.js'
import type { ErrorPage, PageFacts, SourceOffer } from './error-pages.js'
import { CONSENT_PATH, SourceConsent, consentKey } from '../gateway-consent.js'
import { inLoad } from '../tunnel-latch.js'
import { answerConsent, gatewayOffer, isDocumentLoad, offerHeaders } from './gateway-offer.js'
import { clientLeft, cutOff, watchResponse } from './client-left.js'
import { asksForPage, isNavigation, isPageFile, opensPage } from './page-files.js'
import { BufferBudget, MAX_BUFFERED_BYTES } from './buffer-budget.js'
import { expectedLeafOf, workerRefusal } from './leaf-check.js'
import type { ServedSites } from './sites.js'
import { loadChoiceOf, scopeOnly } from './load-choice-of.js'
import { readerBehind, reheldOnWord } from './scheme-mount.js'
import { mountedFirst, refusalOf } from './refused.js'
import { ReloadSchedule } from './reload-schedule.js'
import { failedLoadingContent, timedOutLoadingContent } from './sites.js'
import type { ShellRelay } from './shell-relay.js'
import { paceOf, routeOf } from './route-of.js'
import type { ServeRoutes } from './route-of.js'
import { FILE_RETRIES, readWithRetries } from './retry.js'
import { DIRECT_ROUTE } from '../../route-pace.js'
import type { FetchRoute, SourceHeldNotice } from '../protocol.js'
import { BUFFERED_RESPONSE_DEADLINE_MS, PUBLIC_ADDRESS_CSP, SERVED_CONTENT_CSP, sendBody, sendChecked } from './send-body.js'
import type { ReadPlan } from './send-body.js'

export { BUFFERED_RESPONSE_DEADLINE_MS } from './send-body.js'

/** How long a load stays open after its document was answered by a redirect to its folder: a browser follows one at once, so a load still waiting then has nobody coming for it. */
export const REDIRECT_FOLLOWED_WITHIN_MS = 5_000

/** Ends `loading` as loaded once `REDIRECT_FOLLOWED_WITHIN_MS` has passed, unless a step was listed after the one that ended last now: the request that followed the redirect has opened its own, and ends the load itself. */
function endUnlessFollowed (loading: LoadProgress): void {
  const lastStep = (): LoadStep | undefined => loading.snapshot().steps.at(-1)
  const skipped = lastStep()
  if (skipped === undefined) return
  setTimeout(() => {
    try {
      const last = lastStep()
      if (last?.stage === skipped.stage && last.label === skipped.label && last.startedMs === skipped.startedMs) loading.end('loaded')
    } catch (error) {
      // A fault of the steps never reaches the host, which would otherwise end with the load.
      console.error('[verifier] could not end a load whose redirect nobody followed:', error)
    }
  }, REDIRECT_FOLLOWED_WITHIN_MS).unref()
}

/**
 * What a page step says when its document was not sent whole: the answer it was given, or that the body was cut. `byProtocol` is true for a
 * status a protocol's page chose (`GatheredFile.status`), whose 502 is the integration failing, not the verifier finding a file the tree does not name.
 * A request that names the leaf it expects is the tree's, whatever the page chose.
 */
function unsentWord (status: number, byProtocol: boolean): string {
  if (status < 400) return 'Only part of it was sent'
  if (status === 416) return 'The range asked for is not in the file'
  if (status === 502) return byProtocol ? 'The integration could not read this page' : 'The file is not the one its tree names'
  if (status === 503) return 'The verifier was too busy to send it'
  return `Answered ${String(status)}`
}

/** A host with no port or the default one: every other port would be another origin for the same name. */
const HOST = /^([\x21-\x39\x3b-\x7e]+)(?::443)?$/

function hostOf (req: IncomingMessage, addresses: ProtocolAddresses): string | undefined {
  const host = HOST.exec(req.headers.host?.toLowerCase() ?? '')?.[1]
  if (host === undefined || !addresses.onIntegrationPath(host)) return undefined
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

/** Who the page step names: the row of an integration that checked the page it serves for its scheme (a typed address is read through the person's rows), else the integration behind the claim, from the site that offered it; else the row that served the page; else the browser. */
export function pageFetcher (claim: SchemeClaim | undefined, served: ServedFrom | undefined, installed: InstalledRows): string {
  if (claim !== undefined) return served?.checkedBy === undefined ? integrationLabel(claim.by, MAX_STEP_BY) : rowNameOf(served.checkedBy.id, installed)
  return served?.source === undefined ? 'Orivon' : rowNameOf(served.source, installed)
}

/** `servedRoot` is the root the name resolved to, when the failure was reached after it, and `readFacts` how that root was checked, for a read made for a page (`errorPageHeaders` says what a page does with them). */
function sendError (res: ServerResponse, shown: string, error: unknown, servedRoot?: string, offer?: SourceOffer, integration?: SchemeClaim['by'], installed?: InstalledRows, readFacts?: Pick<PageFacts, 'checkedBy' | 'loadedUnder'>, again?: () => number | undefined, proxyAsks = false): void {
  if (error instanceof OpensOnlyFrom) {
    const { status, html } = renderOpensOnlyFrom(error.scheme, error.site, shown)
    res.writeHead(status, errorPageHeaders('opens-only')).end(html)
    return
  }
  const failure = error instanceof ResolutionError ? error.failure : 'unavailable'
  const said = error instanceof ResolutionError ? error.said : undefined
  // What a row of a claimed scheme worded is shown as the integration's own, under its name and site: never as the browser's, which is the lead and the detail.
  const says = integration !== undefined && said !== undefined ? { name: integration.name, ...(integration.site === undefined ? {} : { site: integration.site }), said } : undefined
  const detail = says !== undefined && error instanceof Error ? error.message : said ?? (error instanceof Error ? error.message : String(error))
  // The page speaks to the person; what the registry itself said goes to the log, which orivon://report carries.
  if (said !== undefined && says === undefined && error instanceof Error) console.error(`[verifier] ${shown}: ${error.message}`)
  const page: ErrorPage = error instanceof NoIntegrationNow ? 'no-integration' : error instanceof SourceHeld ? (error.node === undefined ? 'held' : error.resolver === true ? 'held-resolver' : 'held-node') : failure
  const retryInMs = error instanceof ResolutionError ? error.retryInMs : undefined
  // A failure that says when it passes reloads then. Content that did not arrive may arrive, so its page tries a few more
  // times (`again`); one that offers a source only when time ran out, not when the source answered that it cannot serve it.
  const content = servedRoot !== undefined || failedLoadingContent(error)
  const passes = content && page === 'unavailable' && !(error instanceof ResolutionError && error.lasting === true) && (offer === undefined || timedOutLoadingContent(error))
  const asks = proxyAsks ? renderProxyAsksPage(page, shown) : undefined
  const reloadAfter = asks !== undefined ? undefined : retryInMs !== undefined ? reloadSeconds(retryInMs) : passes ? again?.() : undefined
  const { status, html } = asks ?? renderErrorPage(page, shown, detail, offer, error instanceof RecordsNotLoaded ? error.records : [], says, installed, reloadAfter)
  res.writeHead(status, { ...errorPageHeaders(page, { ...(reloadAfter === undefined ? {} : { reloadAfter }), sourceFault: error instanceof ResolutionError && error.sourceFault, ...(servedRoot === undefined ? {} : { servedRoot, ...readFacts }) }), ...offerHeaders(offer) }).end(html)
}

/**
 * The page for an address in a scheme no descriptor serves and no integration is on for. No script runs on it, and what it names is the address as written,
 * cut at the longest name an address may hold.
 */
function sendNoIntegration (res: ServerResponse, { scheme, name }: NonNullable<ReturnType<ProtocolAddresses['integrationHost']>>, url: URL): void {
  const written = name ?? /^\/([^/]*)/.exec(url.pathname)?.[1] ?? ''
  const shown = `${scheme}://${written.slice(0, MAX_ADDRESS_NAME)}`
  const { status, html } = renderErrorPage('no-integration', shown, `No integration serves ${scheme}:// addresses.`)
  res.writeHead(status, errorPageHeaders('no-integration')).end(html)
}

function redirectTo (res: ServerResponse, origin: string, path: string, search: string): void {
  res.writeHead(301, { location: `${origin}${path}${search}`, 'cache-control': 'no-store', 'content-security-policy': `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}` }).end()
}

/** A file opened only for its size or its headers and then not read: a gatherer that holds a connection for it lets the connection go. */
async function release (file: GatheredFile): Promise<void> {
  try {
    await file.body[Symbol.asyncIterator]().return?.()
  } catch {
    // Nothing is waiting on the file any more.
  }
}

/** Every dot-separated label a DNS label, so the text can only be one host. */
const isHostName = (name: string): boolean => name.split('.').every(isDnsLabel)

/**
 * `https://<scheme>.orivon/<name>/<path>`, where a typed or linked `<scheme>://` address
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

/** `https://<scheme>.orivon/<name>/<path>` of a scheme an integration claims: redirected to the origin of the spelling its row gives the name, which is asked first. */
async function redirectToClaimedAddress (registry: ProtocolRegistry, claim: SchemeClaim, canonical: CanonicalOf, url: URL, res: ServerResponse, left: AbortSignal, scope: string | undefined, partition: string | undefined, route: FetchRoute): Promise<void> {
  const [, written = '', path = '/'] = /^\/([^/]*)(\/.*)?$/.exec(url.pathname) ?? []
  const shown = `${claim.scheme}://${written.slice(0, MAX_ADDRESS_NAME)}`
  try {
    redirectTo(res, await originOfAddress(registry.addresses, claim, written, canonical, left, scope, partition, route), path, url.search)
  } catch (error) {
    if (!left.aborted) sendError(res, shown, error, undefined, undefined, claim.by)
  }
}

async function handle (reloads: ReloadSchedule, registry: ProtocolRegistry, sites: ServedSites, routes: ServeRoutes, consent: SourceConsent, onHeld: (notice: Omit<SourceHeldNotice, 'type'>) => void, shell: ShellRelay | undefined, canonical: CanonicalOf | undefined, readerCounts: ((row: string) => Promise<boolean>) | undefined, readerCountsNow: ((row: string) => Promise<boolean>) | undefined, req: IncomingMessage, res: ServerResponse, budget: BufferBudget, bufferedResponseDeadlineMs: number): Promise<void> {
  // Before anything of the request is read: the route is the one its connection arrived on, which no request can name (`route-of.ts`).
  const route = routeOf(req, routes.listeners)
  if (route === undefined) {
    res.writeHead(400, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end('this connection did not arrive on a route this verifier listens for')
    return
  }
  const host = hostOf(req, registry.addresses)
  const integration = host === undefined ? undefined : registry.addresses.integrationHost(host)
  if (host === undefined || (integration === undefined && registry.addresses.servedName(host) === undefined && registry.addresses.schemeEndpoint(host) === undefined)) {
    res.writeHead(421, { 'content-type': 'text/plain' }).end("this server answers only the names and addresses Orivon's protocols serve")
    return
  }
  // A host the shell serves from a copy it keeps is the shell's to answer for its own site, with the very handler that app's partition uses, whatever the method: nothing below looks at the request.
  if (shell?.wants(host, req.headers) === true) {
    const target = pathOf(req.url, host)
    if (target === undefined) res.writeHead(400, { 'content-type': 'text/plain' }).end('not a path this server serves')
    else shell.relay(req, res, target, SERVED_CONTENT_CSP, () => registry.addresses.displayOrigin(`https://${host}`))
    return
  }
  const url = pathOf(req.url, host)
  // Read by every answer made for a page: whose space it is mounted in, and the choice of source that holds there only.
  const partition = partitionOf(req, host)
  // The choice made for this site holds in its own partition only: another site's page that embeds it would otherwise load it through a source the person never agreed to there, and learn from the result that they chose one. The scope of a tab is the exception: the shell stamps it on every request of that tab to a host of its scheme.
  const choice = partition === `https://${host}` ? loadChoiceOf(req) : scopeOnly(loadChoiceOf(req))
  const settled = async (): Promise<void> => { if (registry.addresses.servedName(host) !== undefined) await mountedFirst(sites, host, partition, route, choice, res) }
  const refusal = refusalOf(req, url)
  if (refusal !== undefined || url === undefined) {
    await settled()
    res.writeHead(refusal?.status ?? 400, refusal?.headers).end(refusal?.text)
    return
  }
  // A scheme no integration is on for has a page of its own. One that has a row is served through it: its endpoint is redirected once the row has spelled the name, and its hosts are mounted below as any host is.
  if (integration !== undefined && (integration.claim === undefined || canonical === undefined)) {
    sendNoIntegration(res, integration, url)
    return
  }
  if (integration?.claim !== undefined && integration.name === undefined && canonical !== undefined) {
    const stop = new AbortController()
    res.once('close', () => { stop.abort(new Error('the client went away')) })
    await redirectToClaimedAddress(registry, integration.claim, canonical, url, res, stop.signal, loadChoiceOf(req).scope, partitionOf(req, host), route)
    return
  }
  const scheme = registry.addresses.schemeEndpoint(host)
  if (scheme !== undefined) {
    redirectToCanonical(registry, scheme, url, res)
    return
  }
  if (url.pathname === CONSENT_PATH) {
    // Only the person's own click in this browser can be a yes; anything else is refused.
    const fromBrowser = shell?.fromBrowser(host, req.headers)
    if (fromBrowser === false || req.headers['sec-fetch-mode'] !== 'navigate' || req.headers['sec-fetch-user'] !== '?1') await settled()
    answerConsent(consent, req.headers, url, consentKey(partition, route), res, `${ERROR_PAGE_CSP}; ${PUBLIC_ADDRESS_CSP}`, fromBrowser)
    return
  }
  const expectedLeaf = expectedLeafOf(req.headers)
  if (expectedLeaf === 'invalid') {
    res.writeHead(400, { 'content-type': 'text/plain' }).end('the expected leaf is not a leaf')
    return
  }
  // Read when a page is sent: a load that found the name has no records forgets where it lived, and the page then says the bare name.
  const shownNow = (): string => registry.addresses.displayOrigin(`https://${host}`)
  // Whatever this request set going stops when its client leaves.
  const left = new AbortController()
  watchResponse(res)
  res.once('close', () => { left.abort(new Error('the client went away')) })
  let file: GatheredFile
  let root: string | undefined
  /** The row of the installed reader whose word is the only check of the site's bytes. */
  let checkedBy: string | undefined
  /** How the root was loaded, in the word the answers that serve its files carry: a 404 for a path it lacks says it to a read made for a page. */
  let loadedUnderWord: string | undefined
  /** The row the person's order asks about after the one that served this site, for the content it served: offered when the page cannot be read. */
  let askAfter: string | undefined
  let loading: LoadProgress | undefined
  let page: StepHandle | undefined
  /** A file the page asked for after its document: counted on the load of that document. */
  let counted: FileHandle | undefined
  let failed = false
  /** The status a protocol's page chose for the document, when it chose one. */
  let protocolStatus: number | undefined
  /** The document is answered by a redirect to its folder's slash form: the request that follows it reads the file and ends the load. */
  let redirected = false
  const unspaced = partition !== undefined && namedPartition(req.headers) === undefined && shell?.isOwnRead(req.headers) === true // a read the shell makes for itself, no page named: `Sites.get` mounts it in no space when there is none to join
  const reloadKey = `${partition ?? ''} ${host}${url.pathname}`
  try {
    if (isPageFile(req, host, partition)) counted = openFile(sites.documentLoad?.(host, partition, route), url.pathname)
    // One install reads one root: a request naming another means the name moved on mid-load, so it reads where the name points now,
    // while a page's own requests go on being served from the root its document came from.
    const expected = req.headers[CONTENT_ROOT_HEADER]
    // An update check of an installed app held its mount to the record the app came from, and the reads of that release name its root.
    const named = typeof expected === 'string' && partition !== undefined ? await sites.held?.(host, partition, route, expected, versionAsked(req.headers)) : undefined
    // Only the shell's own reads for no page (no fetch metadata, no partition named) may ask where the name points now: a page's request, its own or the one the shell makes for an app's page, is held to the root its document came from.
    const fromShell = (req.headers['sec-fetch-site'] === undefined || req.headers['sec-fetch-site'] === 'none') && namedPartition(req.headers) === undefined
    const found = named ?? (typeof expected === 'string' && fromShell
      ? await sites.latest(host, partition, route, isNavigation(req), choice, shell?.backgroundLane(req.headers), unspaced)
      : await sites.get(host, partition, route, isNavigation(req) || asksForPage(req), opensPage(req), choice, asksForPage(req) ? 'page' : shell?.backgroundLane(req.headers), undefined, unspaced))
    const { site, crossCheck } = found
    askAfter = found.askAfter
    // The steps of the load this document ends: the page's own file is the last of them, and its answer is the end of the load.
    if (opensPage(req) !== false) loading = found.progress
    // The root names the page in a header and an ETag, so an identity a source chose is text before it is used as one; a CID a reader reported is named as the pin names it, bare.
    if (site.root !== undefined && 'identity' in site.root && !IDENTITY_TEXT.test(site.root.identity)) throw new ResolutionError('unverifiable', 'the source named its content in a way a score provider cannot file it', true)
    root = site.root === undefined ? undefined : pinnedRootId(site.root)
    // The word of the reader that checked the bytes is the check only while main says it counts (`readerCounts`: how the person's Web3 Score providers rate it):
    // a reader whose word does not count, or one main did not answer for, checked nothing. The header is what the shell records a grant under and what a page's own read of the address is told, so it says so.
    // A file of a page takes main's answer of the last few seconds, so a page of many files costs main one question a row; what outlives the answer (a document, whose word its grants keep for the life of the tab, and a
    // service worker's script) asks main afresh, since nothing tells this process that a rating moved.
    const reader = site.servedFrom?.checkedBy?.id
    const opens = isNavigation(req) || asksForPage(req)
    const outlives = opens || req.headers[SERVICE_WORKER_HEADER] === 'script'
    const askMain = outlives ? readerCountsNow ?? readerCounts : readerCounts
    const wordCounts = reader === undefined || (askMain !== undefined && await askMain(reader))
    checkedBy = wordCounts ? reader : undefined
    // On every answer that serves a file, so the shell can tell how the document it shows was served after the site's mount has been made again, and learn
    // when a file of that document came from a mount nothing checked.
    // The reader is named only to a read the main process made for a page: a page's own request, which a same-origin `fetch()` can make, is never told which reader the person installed and placed first.
    const readerNamed = req.headers[FETCH_READ_HEADER] === '1' ? checkedBy : undefined
    loadedUnderWord = wordCounts ? loadedUnderOf(site) : 'unchecked-https'
    // A document whose hold a reader's word lifted is held again once that word stops counting, not when the mount that lifted it runs out (`reheldOnWord`). The reader of a key's content is asked about only
    // here, while a hold is on: its page loads under `unchecked-https` whatever its word is worth.
    const keyer = opens && reader === undefined && (choice.holdUnchecked ?? []).length > 0 ? readerBehind(site.servedFrom)?.id : undefined
    const holds = opens && (!wordCounts || (keyer !== undefined && !(askMain !== undefined && await askMain(keyer))))
    const reheld = holds ? reheldOnWord(registry.addresses, host, site, choice.holdUnchecked) : undefined
    if (reheld !== undefined) throw reheld
    const loadedUnder: Record<string, string> = { [LOADED_UNDER_HEADER]: loadedUnderWord, ...(readerNamed === undefined ? {} : { [CHECKED_BY_HEADER]: encodeURIComponent(readerNamed) }) }
    // A worker outlives the load that registered it and answers later loads: only bytes a check covered may become one (`workerRefusal`).
    const refusal = req.headers[SERVICE_WORKER_HEADER] === 'script' ? workerRefusal(loadedUnderWord === 'checked', integration !== undefined || (reader !== undefined && registry.installedRows()[reader]?.checksIdentity !== true), expectedLeaf) : undefined
    if (refusal !== undefined) {
      res.writeHead(403, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(refusal)
      return
    }
    // A page a row served is only ever answered from a mount of the row that is the scheme's now, and its tag names that row: a tag one row gave validates nothing another serves.
    // The page of a typed DNS name is the one other kind: the browser read what the name publishes and a row of the record's type loaded it (`via`, held to the check below).
    const claim = integration?.claim
    const via = site.servedFrom?.via
    if (claim !== undefined && via === undefined && site.servedFrom?.source !== claim.by.row) throw new ResolutionError('unavailable', `${host} is now served by another integration: reload the page`)
    // A row a protocol brought reads a name's page through its integration: that integration names the tag, so its answer's policy is not widened by a 304, and it must still be one this table holds.
    if (via !== undefined && !registry.readers.has(via.id)) throw new ResolutionError('unavailable', `${host} is now read through another integration: reload the page`)
    const servedBy = via?.id ?? claim?.by.row
    const etag = root === undefined ? undefined : entityTagOf(taggedRootOf(root, servedBy, site, registry.installedRows()), servedBy, site)
    const moved = movedRefusal(host, req.headers, root, site)
    if (moved !== undefined) { res.writeHead(409, { 'content-type': 'text/plain', 'cache-control': 'no-store' }).end(moved); return }
    // Before any file is opened: an unchanged root answers with no gateway asked.
    const unchanged = etag !== undefined && req.headers['if-none-match'] === etag
    // A site being compared with a second source is sent a file whole the first time, even to a browser that has it, since only a file sent is compared.
    const forComparison = unchanged && crossCheck?.wants(url.pathname) === true && req.method === 'GET' && req.headers.range === undefined && expectedLeaf === undefined && typeof expected !== 'string'
    if (unchanged && !forComparison) {
      res.writeHead(304, notModifiedHeaders(etag, SERVED_CONTENT_CSP, servedBy !== undefined, loadedUnder)).end()
      return
    }
    // A page's file is read again when nothing answered. The page itself is not, since its error page offers Try again and the person's own request starts anew; nor is an install's read, which has its own way to try again.
    const plan: ReadPlan = { route: paceOf(route, routes), left: left.signal, retries: isNavigation(req) || typeof expected === 'string' ? 0 : FILE_RETRIES }
    page = openStep(loading, { stage: 'page', by: pageFetcher(integration?.claim, site.servedFrom, registry.installedRows()), label: url.pathname === '/' ? 'Fetching the page' : `Fetching ${url.pathname}` })
    // The gatherer that reads the document says what it is doing on the page's step, and the bytes this server has sent are only said while it has said nothing.
    let gathererSpoke = false
    const gathererReport: StepReport | undefined = page === undefined ? undefined : (detail, fraction) => { gathererSpoke = true; page?.report(detail, fraction) }
    // A read the shell is only keeping for later gives way, at the sources, to the reads a page waits on. No page's
    // request is taken for one, whatever headers it sets.
    const behind = req.headers[PRIORITY_HEADER] === PRIORITY_BACKGROUND && shell?.isOwnRead(req.headers) === true
    // The document's own read is the load's request: it is what a tunnel that has answered nothing yet is waited on for, when the mount sent none.
    const open = async (range: GatherRange | undefined): Promise<GatheredFile> => await inLoad(loading, async () => await site.open(url.pathname, range, left.signal, gathererReport, url.search.slice(1), behind))
    file = await readWithRetries(async () => await open(undefined), plan.route, plan.left, plan.retries)
    // A directory is served at its slash form, whether as its index.html or as a listing of its entries.
    if (!url.pathname.endsWith('/') && ((file.servedPath.length > 1 && file.servedPath.endsWith('/')) || (file.servedPath.endsWith('/index.html') && !url.pathname.endsWith('/index.html')))) {
      await release(file)
      res.writeHead(301, { location: `${url.pathname}/${url.search}`, 'cache-control': 'no-cache' }).end()
      redirected = true
      page?.skipped('Moved to the address of its folder')
      if (loading !== undefined) endUnlessFollowed(loading)
      return
    }
    // A file that cannot be compared (a listing, or one streamed because it is too large to hold) is not sent again for the comparison's sake.
    if (forComparison && (file.listing === true || file.size > MAX_BUFFERED_BYTES)) {
      crossCheck?.passOver(url.pathname)
      await release(file)
      res.writeHead(304, notModifiedHeaders(etag, SERVED_CONTENT_CSP, servedBy !== undefined, loadedUnder)).end()
      return
    }
    // A protocol's page may answer with a status of its own (a 404 page, a redirect): it is served whole, as the answer to this request alone, with no range and nothing to revalidate.
    const answered = file.status ?? 200
    protocolStatus = file.status
    const plain = answered === 200
    const common: Record<string, string> = {
      'content-type': file.contentType ?? contentTypeFor(file.servedPath),
      'x-content-type-options': 'nosniff',
      // A listing is made whole each time it is asked for, so two reads of it need not agree and no range of it is honoured.
      ...(file.listing === true || !plain ? {} : { 'accept-ranges': 'bytes' }),
      // Revalidated every time: a name can point elsewhere tomorrow, and the root CID says whether it has.
      'cache-control': etag === undefined || !plain ? 'no-store' : 'no-cache',
      'content-security-policy': file.listing === true ? `${ERROR_PAGE_CSP}; ${SERVED_CONTENT_CSP}` : SERVED_CONTENT_CSP,
      ...(etag === undefined || !plain ? {} : { etag }),
      ...missingUnder(root, answered),
      ...loadedUnder
    }
    // A range asked for another version (a download resumed after the site changed) gets the whole of this one.
    const resumesAnother = req.headers['if-range'] !== undefined && req.headers['if-range'] !== etag
    const range = file.listing === true || !plain || resumesAnother ? { kind: 'none' as const } : parseRange(req.headers.range ?? null, file.size)
    if (range.kind === 'unsatisfiable') {
      await release(file)
      res.writeHead(416, { ...common, 'content-range': `bytes */${String(file.size)}` }).end()
      return
    }
    const reopenRange = range.kind === 'satisfiable' && expectedLeaf === undefined ? range.range : undefined
    if (reopenRange !== undefined) {
      await release(file)
      file = await readWithRetries(async () => await open(reopenRange), plan.route, plan.left, plan.retries)
    }
    const reopen = async (): Promise<GatheredFile> => await open(reopenRange)
    const length = range.kind === 'satisfiable' ? range.range.end - range.range.start + 1 : file.size
    // The answer's own headers go under the core's, which it cannot replace; a 204 has no length to say.
    const headers = withAnswerHeaders({ ...common, ...(answered === 204 ? {} : { 'content-length': String(length) }) }, file)
    if (range.kind === 'satisfiable') headers['content-range'] = `bytes ${String(range.range.start)}-${String(range.range.end)}/${String(file.size)}`
    const status = range.kind === 'satisfiable' ? 206 : answered
    // A redirect a protocol's page answers with is followed by the browser at once, as the folder's slash form is: the load stays open for the request that follows.
    if (answered >= 300 && answered < 400 && loading !== undefined) {
      redirected = true
      page?.skipped('Redirected')
      endUnlessFollowed(loading)
    }
    if (expectedLeaf !== undefined) {
      failed = !await sendChecked(res, host, req.url ?? url.pathname, expectedLeaf, status, headers, file, reopen, range.kind === 'satisfiable' ? range.range : undefined, req.method === 'HEAD', budget, partition, bufferedResponseDeadlineMs, plan)
      return
    }
    if (req.method === 'HEAD') {
      await release(file)
      res.writeHead(status, headers).end()
      return
    }
    // Only a file sent whole is compared with a second source: the hash of a range, or of a listing the protocol made, is of no file.
    const whole = crossCheck?.wants(url.pathname) !== true || range.kind === 'satisfiable' || file.listing === true ? undefined : (digest: string): void => { crossCheck.compare(url.pathname, digest) }
    const step = page
    const received = step === undefined && counted === undefined ? undefined : (total: number): void => {
      counted?.received(total)
      if (step !== undefined && !gathererSpoke) step.report(bytesText(total), length > 0 ? Math.min(1, total / length) : undefined)
    }
    failed = !await sendBody(res, status, headers, file, reopen, length, budget, partition, bufferedResponseDeadlineMs, typeof expected === 'string', plan, whole, received)
  } catch (error) {
    failed = true
    page?.failed(error instanceof Error ? error.message : 'the document could not be read')
    if (res.headersSent) cutOff(res)
    else {
      // Told to the shell before the page is sent, so the question is on its way as the holding page arrives.
      if (error instanceof SourceHeld) onHeld({ host, row: error.row, ...(error.server !== undefined && { server: error.server }), ...(error.node !== undefined && { node: error.node }), ...(error.resolver === true && { resolver: true as const }), ...(error.through?.row !== undefined && { resolverRow: error.through.row }), ...(error.through !== undefined && error.through.nodes.length > 0 && { readThrough: error.through.nodes }), navigation: asksForPage(req) })
      sendError(res, shownNow(), error, root, gatewayOffer(consent, req.headers, url, consentKey(partition, route), error, askAfter, route !== 'direct'), integration?.claim?.by, registry.installedRows(), req.headers[FETCH_READ_HEADER] === '1' ? { ...(checkedBy === undefined ? {} : { checkedBy }), ...(loadedUnderWord === undefined ? {} : { loadedUnder: loadedUnderWord }) } : undefined, isDocumentLoad(req) ? () => reloads.next(reloadKey) : undefined, route === 'direct' && routes.proxyAsks?.() === true)
    }
  } finally {
    const unsent = failed || res.statusCode >= 400
    if (unsent) page?.failed(unsentWord(res.statusCode, res.statusCode === protocolStatus && expectedLeaf === undefined))
    page?.done()
    // A file the client closed the request for before it was sent whole (a reload of the tab asks again for what it needs) did not fail: it is left out of the page's counts.
    if (unsent && clientLeft(res)) counted?.cancelled()
    else if (unsent) counted?.failed()
    else counted?.done()
    if (!redirected) loading?.end(unsent ? 'failed' : 'loaded')
    if (!unsent && !redirected) reloads.done(reloadKey)
  }
}

/** `bufferedResponseDeadlineMs` defaults to `BUFFERED_RESPONSE_DEADLINE_MS`; a test shortens it rather than waiting the real deadline out. */
export function createVerifierServer (registry: ProtocolRegistry, sites: ServedSites, certificate: RunCertificate, bufferedResponseDeadlineMs: number = BUFFERED_RESPONSE_DEADLINE_MS, routes: ServeRoutes = { direct: DIRECT_ROUTE, tunnel: () => DIRECT_ROUTE }, consent: SourceConsent = new SourceConsent(), onHeld: (notice: Omit<SourceHeldNotice, 'type'>) => void = () => {}, shell?: ShellRelay, canonical?: CanonicalOf, budget: BufferBudget = new BufferBudget(), readerCounts?: (row: string) => Promise<boolean>, readerCountsNow?: (row: string) => Promise<boolean>): Server {
  const reloads = new ReloadSchedule()
  // `budget` is one for every request this server ever handles, not one per
  // request: it is what lets it track every partition's own share, and their combined total.
  return createServer({ key: certificate.keyPem, cert: certificate.certPem }, (req, res) => {
    // A rejection left unobserved would end the host process, and with it every protocol's page.
    handle(reloads, registry, sites, routes, consent, onHeld, shell, canonical, readerCounts, readerCountsNow, req, res, budget, bufferedResponseDeadlineMs).catch((error: unknown) => {
      console.error('[verifier] request failed:', error)
      if (res.headersSent) res.destroy()
      else res.writeHead(500, { 'content-type': 'text/plain' }).end('the verifier failed on this request')
    })
  })
}
