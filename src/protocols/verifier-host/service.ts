// The verifier host's work, apart from the process it runs in: every
// protocol's providers behind the registry, the loopback server, and the
// answers the shell asks for. entry.ts gives it Electron's net and the parent port.

import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { ADDRESSES } from '../address.js'
import { ResolutionError, followedVersion } from '../resolution/records.js'
import { ProtocolRegistry } from '../registry.js'
import { ProvedNames } from './serve/early-walk.js'
import { createRunCertificate } from './serve/certificate.js'
import type { WebFetch } from './egress.js'
import type { DirectFetch } from './direct-fetch.js'
import { createIntegrationNames } from './integration-names.js'
import { createNameChains } from './name-chains.js'
import type { NameChains } from './name-chains.js'
import { createLiveNamePaths } from './live-name-paths.js'
import { NAME_ROUTER } from '../name-router.js'
import { createSchemeRows } from './scheme-rows.js'
import { loopbackAllowed } from './record-source.js'
import { fixtureSeamOf, startProtocols } from './protocols.js'
import { createNodeAsker } from './node-asker.js'
import { startTunnelProtocols } from './tunnel-protocols.js'
import { SourceConsent, consentKey } from './gateway-consent.js'
import { isAnsweredRoute, MAX_CANONICAL_PARTITION, MAX_HOST_CHARS, MAX_LOAD_ROWS, PROTOCOL_CANONICAL_NAME, clipMessage } from './protocol.js'
import type { AnsweredRoute, FetchRoute, FromHost, HostLoadChoice, LoadChoice, NameChainEntry, NamePaths, HostConfig, HostReplies, HostRequest, RelayToHost, ShellServes, SiteProvenance, ToHost, TunnelRoute } from './protocol.js'
import { createVerifierServer } from './serve/server.js'
import { ShellRelay } from './serve/shell-relay.js'
import { paceOn } from './pace.js'
import { tunnelOfTable } from './tunnel-words.js'
import { TunnelLatch } from './tunnel-latch.js'
import { clampRows, clampServedFrom, schemeSourceOf, sourceOf } from './provenance-limits.js'
import type { RoutePace } from '../route-pace.js'
import { choiceOfRequest } from './serve/load-choice-of.js'
import { MAX_CONCURRENT_CODE_MOUNTS, MAX_MOUNTS_PER_PRINCIPAL, Sites } from './serve/sites.js'
import { RoutedSites } from './serve/routed-sites.js'
import { mustRemount } from './serve/site-facts.js'
import { postProgress } from './serve/load-progress-post.js'
import { postingWalks } from './walk-listing.js'
import { DEFAULT_LOAD_ORDER } from '../resolution/load-order.js'
import type { LoadRow } from '../resolution/load-order.js'
import { recordTypeOf } from '../resolution/walk.js'
import type { SiteRecord, TunnelOfTable } from './serve/sites.js'
import { codeOrderOf } from './code-order.js'
import { byRows } from './code-rows.js'
import { failingClosed } from './reader-counts.js'
import { noteOutcome } from './serve/tunnel-decided.js'
import { listenOnRoutes, requireKey } from './serve/route-listeners.js'
import type { RoutePorts } from './serve/route-listeners.js'
import { ListenerRoutes } from './serve/route-of.js'
import { nameRecords } from './name-records.js'
import { dnslinkValuesOf } from './dnslink-values.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted } from './egress.js'
import { PartitionSlots } from '../gateways/partition-slots.js'
import { FETCHES_PER_PARTITION, recordFetch } from './record-fetch.js'
import { createProtocolAsker } from './protocol-asker.js'
import { createSchemeAnswerer } from './scheme-answerer.js'
import type { CallCarrier, SchemeAnswerer } from './scheme-answerer.js'
import { throughRows } from './scheme-walk.js'
import { viaOfRow } from './scheme-row.js'
import type { SchemeReads } from './scheme-row.js'
import type { DnsRecordsOf } from './serve/scheme-mount.js'
import { acceptedRowSources, rowsOfClaim } from './scheme-row-source.js'
import { BufferBudget } from './serve/buffer-budget.js'
import { hostIsUnder } from './serve/scheme-mount.js'
import type { SchemeMounter } from './serve/scheme-mount.js'
import { lookupRefusal, tunnelReadRefusal } from './tunnel-reads.js'
import { integrationLabel } from '../scheme-claims.js'
import type { SchemeClaim } from '../scheme-claims.js'

/** What a tunnel's websites are served from. `codeSites` is the table the reads of a principal's code mount in, with a cap of its own, so a principal that reads many CIDs evicts no website's proven mount, and a share of the proofs for each principal, so one that asks for names nobody serves holds one proof and not all four. */
interface TunnelSet { readonly registry: ProtocolRegistry, readonly chains: NameChains, readonly sites: Sites, readonly codeSites: Sites, readonly route: RoutePace, readonly latch: TunnelLatch }

export interface HostDeps {
  readonly fetch: WebFetch
  readonly resolveHost: (host: string) => Promise<readonly string[]>
  /**
   * The lookup the check of a CCIP-Read gateway judges a name by (`egress.ts`): the name relay's while it runs, which main answers
   * for (`relayed-addresses.ts`), and `resolveHost` while it does not. Left out, the check uses `resolveHost`.
   */
  readonly resolveForCheck?: (host: string) => Promise<readonly string[]>
  /** Whether `fetch` leaves by a front that decides a name on the integration path now. Left out: it does not. */
  readonly namesCarried?: () => boolean
  /** Whether the word of the installed reader behind row `row` counts as the check of its bytes, which only main knows (`readerWordCounts`); asked for the files of a page, from the answer kept a few seconds (`reader-word-asker.ts`). Left out, none counts. */
  readonly readerCounts?: (row: string) => Promise<boolean>
  /** The same question asked afresh, for what outlives the read it answers (a document's word, a frame's, a service worker's script) and each time a principal's code is read through a row (`byRows`: when it chooses the row, and at every read of the mount it made); left out, `readerCounts` is used. */
  readonly readerCountsNow?: (row: string) => Promise<boolean>
  readonly post: (message: FromHost) => void
  /** True only in a test build; fixture names are refused otherwise, whatever the config says. */
  readonly fixturesAllowed: boolean
  /** The egress of a source an installed integration brought (`endpointTransport`), pinned to the address already checked. GET/HEAD only, no redirect. */
  readonly directFetch: DirectFetch
  /** CCIP-Read's own egress (egress.ts's `guardedCcipRequest`): pinned to
   * the address `resolveHost` already checked, so a re-resolving fetch can
   * never dial somewhere else than what was checked. Unlike `directFetch`
   * above, allows the POST form and follows a redirect (the caller decides
   * whether to, per hop). */
  readonly ccipFetch: DirectFetch
  /** The `https` and `http` record sources' own egress (record-source.ts): a pinned dial like `ccipFetch`, but one that reaches plain HTTP on port 80 too and
   * hands a redirect back to the source, which follows it within the record's origin. A separate instance, since the CCIP-Read and gateway ones refuse `http`. */
  readonly recordFetch: DirectFetch
  /** Everything a website in a tunnel's profile needs from the network goes through this and nothing else: that profile's front (`routed-fetch.ts`). */
  readonly routedFetch: (route: TunnelRoute) => WebFetch
  /**
   * How the chain light client reaches a server the person runs on this computer or their home network, at an address literal
   * they typed in (`local-rpc-fetch.ts`): Node sockets to that address, never a proxy and never a tunnel, on every route. Absent in a
   * host with no such path: a light client whose config names a local server then does not start.
   */
  readonly localFetch?: WebFetch
}

export interface RunningHost {
  readonly server: Server
  readonly port: number
  /** The port of each tunnel's listener, for the tunnels the config named: a front of that tunnel's profile splices its connections to it, and a request on it is that tunnel's. */
  readonly routePorts: RoutePorts
  readonly fingerprint: string
  /** Answers `request`. When `cancelled` fires the work is stopped as far as it can be (the fetches of a read end), and the answer is whatever the stopped work ends with; one already cancelled is not begun. */
  answer: (request: HostRequest, cancelled?: AbortSignal) => Promise<HostReplies[HostRequest['kind']]>
  /** Main cleared what it kept of where each name's content lives, or replaced it: the pages spell names by these from the next one. */
  nameSchemes: (schemes: Readonly<Record<string, string>>) => void
  /** Whether the system's proxy asks for a sign-in nobody has given: a page that fails meanwhile says so. */
  proxyAsks: (asks: boolean) => void
  /** The person changed the load order: no mount made under the old one is served again, and the next one follows this. */
  loadOrder: (order: readonly LoadRow[]) => void
  /** The rows of the groups of name resolvers changed: no mount made under the old list is served again, and the next name is asked of these. */
  nameResolvers: (resolvers: readonly NameChainEntry[]) => void
  /** The paths of the top-level domains changed: what the host holds is replaced. */
  namePaths: (paths: NamePaths) => void
  /** The paths of the top-level domains as the host holds them now. */
  readNamePaths: () => NamePaths
  /** The address schemes integrations claim changed: every address table the host reads serves, shows and words these from the next request. */
  protocolSchemes: (schemes: readonly unknown[]) => void
  /** Main's answer to a call the host made to a chain node or an installed name resolver. */
  codeReply: (reply: Extract<ToHost, { type: 'code-reply' }>) => void
  /** Main's answer to a call to a source that runs as a page. */
  gatherReply: (message: Extract<ToHost, { type: 'gather-reply' }>) => void
  /** Main's answer to a call to the active row of an address scheme. */
  protocolReply: (message: Extract<ToHost, { type: 'protocol-reply' }>) => void
  /** Main's word that the first byte of an answer came back through the front of `route`: it answers that tunnel's latch, which nothing a reader answers does. A route that is not one is dropped. */
  tunnelAnswered: (route: AnsweredRoute) => void
  /** Main's word that what carries `route` changed: nothing has answered through it as it is now, whatever the host's own requests or main told before. */
  tunnelForgotten: (route: AnsweredRoute) => void
  /** A line an installed integration says of a call the host made to it (a name resolver, a source that runs as a page, the row of a scheme), for the step the host listed for that call. */
  callProgress: (message: Extract<ToHost, { type: 'call-progress' }>) => void
  /** What the shell says about the hosts it serves from a copy it keeps: the set of them, or the answer to a request it was handed. */
  shell: (message: ShellServes | RelayToHost) => void
}

/** The choice a request of the shell carries counts in the site's own partition only, as a page's request gets none outside it (`serve/server.ts`): a mount of a host that another site's page named would otherwise load it through a source the person chose for it elsewhere. */
function choiceIn (request: HostLoadChoice & { readonly host: string, readonly partition: string, readonly only?: unknown }): LoadChoice {
  if (request.partition === `https://${request.host}`) return choiceOfRequest(request)
  return choiceOfRequest({})
}

export async function startHost (config: HostConfig, deps: HostDeps): Promise<RunningHost> {
  const consent = new SourceConsent()
  let order = config.loadOrder ?? DEFAULT_LOAD_ORDER
  // `code`: the table is the one a principal's code reads in, which never reaches a gateway while the person's node is their content source.
  const everySites: Array<{ readonly sites: Sites, readonly code: boolean, readonly registry: ProtocolRegistry }> = []
  const askNode = createNodeAsker(deps.post)
  // While the whole browser is on a tunnel, a request of the shared table through the host's fetch goes out through it.
  const browserTunnel = config.front === undefined ? undefined : new TunnelLatch()
  // The protocols of a tunnel are started at the first request of a website in its profile: a person who uses one tunnel never pays for the other's.
  const tunnelSets = new Map<TunnelRoute, TunnelSet>()
  // The tunnel a table's loads leave through: the whole browser's while it is on one, or the tunnel of a profile's table once started. A table on none has none.
  const latchOf = (tunnel: TunnelRoute | undefined): TunnelLatch | undefined => tunnel === undefined ? browserTunnel : tunnelSets.get(tunnel)?.latch
  // The calls a row serves a load's content with are carried by main, so no fetch of the host's sees them: they are the load's requests through the tunnel its table leaves by, told to that tunnel's latch (`TunnelLatch.carrying`).
  const carrierOf = (tunnel: TunnelRoute | undefined): CallCarrier | undefined => tunnel === undefined && browserTunnel === undefined ? undefined : async (call) => {
    const latch = latchOf(tunnel)
    return latch === undefined ? await call() : await latch.carrying(call)
  }
  // The tunnels main said have carried a response back (`TunnelAnsweredMessage`): the only thing, besides the host's own fetches, that answers a latch. A tunnel whose table starts later is answered when it starts.
  const answeredRoutes = new Set<AnsweredRoute>((config.tunnelsAnswered ?? []).filter(isAnsweredRoute))
  if (answeredRoutes.has('browser')) browserTunnel?.answeredThrough()
  // What a row a protocol integration brought asks is made from the answerer its own scheme row is part of, so it is looked up when an address is opened, not when the protocols start.
  // A table in a tunnel reads them only where the person let integrations serve its sites, as every integration's pages are.
  const rowReadsIn = (tunnel: TunnelRoute | undefined): (() => SchemeReads) => () => {
    // One rule for every reader of a tunnel's website (`tunnel-reads.ts`): checked at the head of each call, so a refused read is never asked of the integration.
    const admit = (via: SchemeClaim): void => {
      const refused = tunnelReadRefusal(config, tunnel, via)
      if (refused !== undefined) throw refused
    }
    return {
      admit,
      canonical: async (scheme, written, signal, scope, partition, via) => { admit(via); return await schemeAnswerer.canonical(scheme, written, signal, scope, partition, via, tunnel) },
      mount: async (scheme, name, partition, signal, progress, scope, via, report) => { admit(via); return await schemeAnswerer.mount(scheme, name, partition, signal, progress, scope, tunnel ?? 'direct', via, carrierOf(tunnel), report) }
    }
  }
  const { protocols, stores, route, dnsRecords } = startProtocols(config, browserTunnel === undefined ? deps : { ...deps, fetch: browserTunnel.watching(deps.fetch) }, rowReadsIn(undefined))
  // The installed name resolvers are asked through main by one asker, so call ids never repeat.
  const names = createIntegrationNames(config.nameResolvers, askNode)
  const livePaths = createLiveNamePaths(config.namePaths, (line) => { console.warn(line) })
  // The readers of this process (the URL fence, the server's check of a host, the guard of its lookups) ask the table the browser's readers ask, which holds the sets main sent.
  const followPaths = (): void => { NAME_ROUTER.setPaths(livePaths.current()) }
  followPaths()
  const fixtures = fixtureSeamOf(config, deps)
  const namesOn = (via: RoutePace, travels: FetchRoute): Parameters<typeof createNameChains>[2] => ({ ...(travels === 'direct' ? {} : { tunnel: travels }), ...(fixtures === undefined ? {} : { fixtures }), allowLoopback: loopbackAllowed(config, deps), budgetMs: () => paceOn(via).mountTimeoutMs, log: (line) => { console.warn(line) }, listWalk: postingWalks(travels, deps.post) })
  const chains = createNameChains(protocols, names, namesOn(route, 'direct'))
  const registry = new ProtocolRegistry(chains.protocols, chains.resolverOf)
  for (const source of acceptedRowSources(config.protocolRows)) if (source.idle !== true) registry.readers.add(source.handle)
  // The schemes integrations claim are read in every table this host holds: the registry's, each tunnel's, and the one the URL fence and the light client read.
  const schemeRows = createSchemeRows(config.protocolSchemes)
  const protocolAsker = createProtocolAsker(deps.post)
  // The pages of a claimed scheme are read from its row, through main, in whichever table the site's profile uses; a table in a tunnel reads them only where the person let integrations serve its sites, as every integration's pages are.
  // The server's own budget, so what a row's answers hold in memory (the chunks kept, an answer held whole) counts against the partition's share with the files it sends.
  const buffered = new BufferBudget()
  const schemeAnswerer = createSchemeAnswerer({ asker: protocolAsker, claimOf: schemeRows.claimOf, ...(config.protocolPartitionSalt === undefined ? {} : { salt: config.protocolPartitionSalt }), served: (address) => registry.addresses.servedUrl(address), budget: buffered, paceOf: (travels) => travels === 'direct' ? route : tunnelSet(travels).route })
  // Whether main says the word of the reader behind `row` counts: a host given no way to ask, a failed ask and a read stopped meanwhile are a word that does not count.
  const readerCounts = failingClosed(deps.readerCounts)
  // What a row's mount is made with, for a website's walk (`throughRows`) and for a principal's code read (`byRows`).
  const rowDeps = { config, claimOf: schemeRows.claimOf, answerer: schemeAnswerer }
  const readerCountsNow = failingClosed(deps.readerCountsNow ?? deps.readerCounts)
  const schemesIn = (tunnel: TunnelRoute | undefined): SchemeMounter & Pick<SchemeAnswerer, 'canonical'> => {
    if (tunnel === undefined && browserTunnel === undefined) return schemeAnswerer
    // The claim of the scheme says whether its integration reaches a node: the same rule as a row's (`tunnel-reads.ts`), asked before the integration is.
    const admit = (scheme: string): void => {
      const refused = tunnelReadRefusal(config, tunnel, schemeRows.claimOf(scheme) ?? {})
      if (refused !== undefined) throw refused
    }
    return {
      canonical: async (scheme, written, signal, scope, partition, via) => { admit(scheme); return await schemeAnswerer.canonical(scheme, written, signal, scope, partition, via, tunnel) },
      mount: async (scheme, name, partition, signal, progress, scope) => { admit(scheme); return await schemeAnswerer.mount(scheme, name, partition, signal, progress, scope, tunnel, undefined, carrierOf(tunnel)) }
    }
  }
  schemeRows.follow(ADDRESSES)
  schemeRows.follow(registry.addresses)
  // Its own pages spell a name the way the address bar does: by the scheme main kept from earlier runs, then by the row this host chose for it.
  const learned = new Map(Object.entries(config.nameSchemes ?? {}))
  registry.addresses.learnSchemes((name) => learned.get(name))
  // A yes is kept for the route it was given on; what is remembered of a name is one for every route, so a yes waiting on any of them holds a read ahead back.
  const yesWaiting = (partition: string): boolean => ['direct', ...tunnelSets.keys()].some((travels) => consent.pending(consentKey(partition, travels)) !== undefined)
  const proved = new ProvedNames(config.provedNames, (host, kept) => { deps.post({ type: 'name-proved', host, proved: kept }) }, yesWaiting)
  // What a typed DNS name publishes is looked up only for a load some row of its scheme may serve on the route the load is on: the rule that refuses a row of a tunnel's website (`tunnel-reads.ts`), asked before any query leaves.
  const dnsRecordsOn = (tunnel: TunnelRoute | undefined, read: DnsRecordsOf): DnsRecordsOf => async (domain, signal, scheme) => {
    const refused = lookupRefusal(config, tunnel, rowsOfClaim(acceptedRowSources(config.protocolRows), schemeRows.claimOf(scheme)).map(viaOfRow))
    if (refused !== undefined) throw refused
    return await read(domain, signal, scheme)
  }
  // A top-level-domain name is shown by the source its records were tried on, which is known once a row is chosen for them, and as the bare name once they are found not to exist.
  const sitesOf = (of: ProtocolRegistry, via: RoutePace, travels: FetchRoute, code = false, tunnel?: TunnelOfTable, schemes?: SchemeMounter, dns?: DnsRecordsOf): Sites => {
    const made = new Sites(of, Date.now, () => paceOn(via).mountTimeoutMs, (host, row) => {
      const served = of.addresses.servedName(host)
      if (served?.namespace.startsWith('.') !== true) return
      // No row: the name's records were not found, so nothing is known of where its page would live and it is shown as the bare name, which is said only when it was shown otherwise.
      if (row === undefined) {
        proved.drop(served.name)
        if (learned.delete(served.name)) deps.post({ type: 'name-scheme', host: served.name, scheme: '' })
        return
      }
      const scheme = of.shownSchemeOfRow(row)
      if (scheme === undefined) return
      learned.set(served.name, scheme)
      deps.post({ type: 'name-scheme', host: served.name, scheme })
    }, (site, partition) => mustRemount(site, consent.pending(consentKey(partition, travels))), (partition, row) => consent.take(consentKey(partition, travels), row), code ? codeOrderOf(order, of.installedRows()) : order, code ? MAX_MOUNTS_PER_PRINCIPAL : undefined,
    // The reads of a principal's code are no page load: only a website's load is listed on the loading screen.
    code ? undefined : (progress, host, partition) => { postProgress(progress, host, partition, travels, deps.post) },
    code ? undefined : tunnel,
    // A principal's read of content is read from the row that serves the scheme, as a website's page is, with no row of a walk (as a typed address is). Who may mount what: the
    // host the read mounts is built here from a content id the host parsed itself, so the principal's code names neither a host nor a scheme, and the row asked is the scheme's
    // own claim, never one it names. In which partition: only its own, `code:<principal>` (`codeReadRefusal`), whose hash is the key the row is told; a partition a website could
    // be in is refused before any mount, and this table's mounts and slots are its own, so a read warms no name for a page and takes no page's slot.
    schemes === undefined ? undefined : code ? byRows({ ...rowDeps, readerCounts: readerCountsNow }, schemes, travels === 'direct' ? undefined : travels, () => codeOrderOf(order, of.installedRows())) : throughRows(rowDeps, schemes, travels === 'direct' ? undefined : travels),
    code ? MAX_CONCURRENT_CODE_MOUNTS : undefined,
    dns,
    // The word that lifts the hold on a claimed scheme's page is the one the server holds a document to: asked of main afresh, since the mount outlives the answer.
    readerCountsNow,
    // A principal's read is no load of a page: it remembers and starts nothing.
    code ? undefined : proved)
    everySites.push({ sites: made, code, registry: of })
    return made
  }
  const tunnelSet = (tunnel: TunnelRoute): TunnelSet => {
    let set = tunnelSets.get(tunnel)
    if (set === undefined) {
      const protocolsOf = startTunnelProtocols(config, deps, stores, tunnel, rowReadsIn(tunnel))
      const tunnelChains = createNameChains(protocolsOf.protocols, names, namesOn(protocolsOf.route, tunnel))
      const tunnelRegistry = new ProtocolRegistry(tunnelChains.protocols, tunnelChains.resolverOf)
      for (const source of acceptedRowSources(config.protocolRows)) if (source.idle !== true) tunnelRegistry.readers.add(source.handle)
      schemeRows.follow(tunnelRegistry.addresses)
      set = { registry: tunnelRegistry, chains: tunnelChains, sites: sitesOf(tunnelRegistry, protocolsOf.route, tunnel, false, tunnelOfTable(protocolsOf.latch, tunnel, config.tunnelNames), schemesIn(tunnel), dnsRecordsOn(tunnel, protocolsOf.dnsRecords)), codeSites: sitesOf(tunnelRegistry, protocolsOf.route, tunnel, true, undefined, schemesIn(tunnel), dnsRecordsOn(tunnel, protocolsOf.dnsRecords)), route: protocolsOf.route, latch: protocolsOf.latch }
      if (answeredRoutes.has(tunnel)) protocolsOf.latch.answeredThrough()
      tunnelSets.set(tunnel, set)
    }
    return set
  }
  const registryOf = (tunnel: TunnelRoute | undefined): ProtocolRegistry => tunnel === undefined ? registry : tunnelSet(tunnel).registry
  const chainsOf = (tunnel: TunnelRoute | undefined): NameChains => tunnel === undefined ? chains : tunnelSet(tunnel).chains
  /** What each route kept of a name's walk, for a change that can change an answer on every route. */
  const forgetWalks = (host?: string): void => {
    chains.forget(host)
    for (const set of tunnelSets.values()) set.chains.forget(host)
  }
  const sites = new RoutedSites(sitesOf(registry, route, 'direct', false, browserTunnel === undefined ? undefined : tunnelOfTable(browserTunnel, 'browser', config.tunnelNames), schemesIn(undefined), dnsRecordsOn(undefined, dnsRecords)), (tunnel) => tunnelSet(tunnel).sites)
  const codeSites = new RoutedSites(sitesOf(registry, route, 'direct', true, undefined, schemesIn(undefined), dnsRecordsOn(undefined, dnsRecords)), (tunnel) => tunnelSet(tunnel).codeSites)
  const certificate = createRunCertificate()
  const fetchSlots = new PartitionSlots(Number.MAX_SAFE_INTEGER, FETCHES_PER_PARTITION, false)
  const shell = new ShellRelay({ post: deps.post, ownReadToken: config.shell?.ownReadToken })
  shell.setServed(config.shell?.origins ?? [])
  const listeners = new ListenerRoutes()
  let proxyAsks = config.proxyAsks === true
  const server = createVerifierServer(registry, sites, certificate, undefined, { direct: route, tunnel: (tunnel) => tunnelSet(tunnel).route, listeners, proxyAsks: () => proxyAsks }, consent, (held) => { deps.post({ type: 'source-held', ...held }) }, shell, async (scheme, written, signal, scope, partition, route) => await schemesIn(route === undefined || route === 'direct' ? undefined : route).canonical(scheme, written, signal, scope, partition), buffered, readerCounts, readerCountsNow)
  server.once('close', () => { shell.dispose() })
  requireKey(server, config.listenerKey)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(config.port, '127.0.0.1', () => {
      server.off('error', reject)
      resolve()
    })
  })
  listeners.bind((server.address() as AddressInfo).port, 'direct')
  const routePorts = await listenOnRoutes(server, listeners, config.routePorts)

  /** The source of a mount a claimed scheme's row made: the row is named by its handle and the integration by the name every screen gives it. */
  const schemeSourceFor = (row: string): SiteProvenance['source'] => {
    const claim = schemeRows.claims().find((candidate) => candidate.by.row === row)
    return claim === undefined ? undefined : schemeSourceOf(claim.by)
  }

  const provenanceOf = (host: string, { site, resolver, nameRow, mountedAt, candidates, recordTypes, crossCheck }: SiteRecord, of: ProtocolRegistry): SiteProvenance => {
    const version = followedVersion(site.root, site.version)
    return ({ host, resolver, ...(nameRow !== undefined && { nameRow }), ...(site.servedFrom?.source !== undefined && { source: schemeSourceFor(site.servedFrom.source) ?? sourceOf(site.servedFrom.source, of.installedRows()) }), ...(site.root !== undefined && { root: site.root }), ...(version !== undefined && { version }), pointers: site.pointers, ddoc: site.ddoc(), mountedAt, ...(site.servedFrom !== undefined && { servedFrom: clampServedFrom(site.servedFrom) }), rows: clampRows(candidates.map((candidate) => ({ row: candidate.row, record: recordTypeOf(candidate.record) ?? candidate.record.type }))), recordTypes: recordTypes.slice(0, MAX_LOAD_ROWS), ...(crossCheck !== undefined && { crossCheck: crossCheck.report() }) })
  }

  /** How the row of `request.scheme` spells `request.name`, asked as a load of an address asks it, so its refusals are the load's: no integration on, a name it is not asked about, a claim held for one site, a tunnel it may not be asked on. */
  const spelled = async (request: Extract<HostRequest, { kind: 'canonical' }>, cancelled?: AbortSignal): Promise<HostReplies['canonical']> => {
    if (typeof request.scheme !== 'string' || typeof request.name !== 'string' || typeof request.partition !== 'string' || request.partition === '' || request.partition.length > MAX_CANONICAL_PARTITION) throw new Error('not an address to spell')
    try {
      const name = await schemesIn(request.route).canonical(request.scheme, request.name, cancelled, undefined, request.partition)
      // A spelling main would not take (a capital letter, a character no name has) is the integration's fault and answered as a refusal like any other: main's own check of this reply is left to catch a host that lies.
      if (!PROTOCOL_CANONICAL_NAME.test(name)) {
        const claim = schemeRows.claimOf(request.scheme)
        return { ok: false, reason: clipMessage(`${claim === undefined ? `${request.scheme}://` : integrationLabel(claim.by)} gave a spelling that is no address`) }
      }
      return { ok: true, name }
    } catch (error) {
      if (!(error instanceof ResolutionError)) throw error
      return { ok: false, reason: clipMessage(error.message), ...(error.said === undefined ? {} : { refusal: clipMessage(error.said) }) }
    }
  }

  const answer = async (request: HostRequest, cancelled?: AbortSignal): Promise<HostReplies[HostRequest['kind']]> => {
    cancelled?.throwIfAborted()
    switch (request.kind) {
      case 'name-records': return await nameRecords(request, request.route === undefined ? registry : tunnelSet(request.route).registry, cancelled)
      case 'name-outcome': {
        if (typeof request.host !== 'string') throw new Error('not a host name')
        const outcome = await chainsOf(request.route).outcome(request.host, cancelled)
        noteOutcome(request.host, request.route, outcome)
        return outcome
      }
      case 'dnslink-values': {
        const fetch = request.route === undefined ? deps.fetch : deps.routedFetch(request.route)
        return await dnslinkValuesOf(request, dohTxtResolver(config.dnsOverHttps, allowlisted(config.dnsOverHttps, fetch, 'DNS-over-HTTPS'), request.route === undefined ? route : tunnelSet(request.route).route), cancelled)
      }
      case 'canonical': return await spelled(request, cancelled)
      case 'record-fetch': return await recordFetch(request, codeSites, fetchSlots, registryOf(request.route).installedRows(), readerCounts, cancelled)
      case 'name-forget': {
        if (typeof request.host !== 'string' || request.host.length === 0 || request.host.length > MAX_HOST_CHARS) throw new Error('not a host name')
        forgetWalks(request.host)
        proved.forget(request.host)
        return { forgotten: everySites.reduce((total, kept) => total + kept.sites.forgetHost(request.host), 0) }
      }
      case 'mount': {
        const choice = choiceIn(request)
        // A prove-now asks whether the name moved: no walk a front's question left a moment ago may answer it.
        if (request.latest === true) chainsOf(request.route).forget(request.host)
        return provenanceOf(request.host, await (request.latest === true ? sites.proveNow(request.host, request.partition, request.route, choice) : sites.latest(request.host, request.partition, request.route, false, choice, request.lane)), registryOf(request.route))
      }
      case 'provenance': {
        const current = await sites.current(request.host, request.partition, request.route, choiceIn(request))
        return current === undefined ? null : provenanceOf(request.host, current, registryOf(request.route))
      }
    }
  }

  return {
    server,
    port: (server.address() as AddressInfo).port,
    routePorts,
    fingerprint: certificate.fingerprint,
    answer,
    proxyAsks: (asks) => { proxyAsks = asks },
    nameSchemes: (schemes) => {
      learned.clear()
      proved.clear()
      for (const [name, scheme] of Object.entries(schemes)) learned.set(name, scheme)
    },
    gatherReply: (message) => { stores.gather.reply(message) },
    protocolReply: (message) => { protocolAsker.reply(message) },
    tunnelAnswered: (route) => {
      if (!isAnsweredRoute(route)) return
      answeredRoutes.add(route)
      latchOf(route === 'browser' ? undefined : route)?.answeredThrough()
    },
    tunnelForgotten: (route) => {
      if (!isAnsweredRoute(route)) return
      answeredRoutes.delete(route)
      proved.abandon()
      latchOf(route === 'browser' ? undefined : route)?.forget()
    },
    callProgress: (message) => { askNode.progress(message); stores.gather.progress(message); protocolAsker.progress(message) },
    loadOrder: (next) => {
      order = next
      for (const { sites: table, code, registry: of } of everySites) table.setOrder(code ? codeOrderOf(next, of.installedRows()) : next)
    },
    nameResolvers: (resolvers) => {
      names.set(resolvers)
      // A name resolved through a resolver the person has since moved or removed is not served again: the mounts are made anew, under the list as it is.
      for (const { sites: table, code, registry: of } of everySites) table.setOrder(code ? codeOrderOf(order, of.installedRows()) : order)
    },
    namePaths: (paths) => { livePaths.set(paths); followPaths() },
    readNamePaths: livePaths.current,
    protocolSchemes: (schemes) => {
      const rowsBefore = new Map(schemeRows.claims().map((claim) => [claim.scheme, claim.by.row]))
      schemeRows.set(schemes)
      const rowsNow = new Map(schemeRows.claims().map((claim) => [claim.scheme, claim.by.row]))
      // A scheme whose row is another now, or none, is not served from what its earlier row mounted: the next request asks the row it has.
      const moved = new Set<string>()
      const left = new Set<string>()
      for (const [scheme, row] of rowsBefore) if (rowsNow.get(scheme) !== row) { moved.add(scheme); left.add(row) }
      for (const [scheme, row] of rowsNow) if (rowsBefore.get(scheme) !== row) moved.add(scheme)
      // A name's page the Web3 row read through the row that left is not served either: it stands at the name's own address, not under the scheme's.
      if (moved.size > 0) proved.abandon()
      if (moved.size > 0) for (const { sites: table } of everySites) { table.forgetWhere((host) => hostIsUnder(host, moved)); table.forgetServedVia(left) }
    },
    codeReply: (reply) => { askNode.reply(reply) },
    shell: (message) => {
      if (message.type === 'shell-serves') shell.setServed(message.origins)
      else shell.receive(message)
    }
  }
}
