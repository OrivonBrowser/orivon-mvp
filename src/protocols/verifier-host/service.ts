// The verifier host's work, apart from the process it runs in: every
// protocol's providers behind the registry, the loopback server, and the
// answers the shell asks for. entry.ts gives it Electron's net and the parent port.

import type { AddressInfo } from 'node:net'
import type { Server } from 'node:https'
import { BUILTIN_ADDRESSES } from '../builtin.js'
import { ProtocolRegistry } from '../registry.js'
import type { Eip1193Provider } from '../resolution/eth-net-selection.js'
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
import type { ChunkCheckPool } from './chunk-check-pool.js'
import { fixtureSeamOf, startProtocols } from './protocols.js'
import { createEthNodes } from './eth-nodes.js'
import { startTunnelProtocols } from './tunnel-protocols.js'
import { NodeLinks } from './node-link.js'
import { SourceConsent } from './gateway-consent.js'
import { ANSWERED_ROUTES, ETH_TEST_NETWORKS, MAX_HOST_CHARS, MAX_LOAD_ROWS } from './protocol.js'
import type { AnsweredRoute, EthProviderEntry, FetchRoute, FromHost, HostLoadChoice, LoadChoice, NameChainEntry, NamePaths, NodeNotice, HostConfig, HostReplies, HostRequest, LightClientConfig, LightClientState, RelayToHost, ShellServes, SiteProvenance, ToHost, TunnelRoute } from './protocol.js'
import { createVerifierServer } from './serve/server.js'
import type { CheckpointRenewal, ClientLane } from './light-client/light-client.js'
import { ShellRelay } from './serve/shell-relay.js'
import type { LightClientPace } from './pace.js'
import { pinGnosisClock } from './light-client/clock.js'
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
import { ResolutionError } from '../resolution/records.js'
import { recordTypeOf } from '../resolution/walk.js'
import type { SiteRecord, TunnelOfTable } from './serve/sites.js'
import { codeOrderOf } from './code-order.js'
import { ipfsFolder, ipfsGet } from './code-reads.js'
import { ipfsPin, ipfsPins, keepDepsOf } from './ipfs-keep.js'
import { ipfsPublish } from './ipfs-publish.js'
import { failingClosed, firstCounting } from './reader-counts.js'
import { IPFS_NODE_IDENTITY, IPFS_NODE_WORDS } from '../ipfs-node/protocol.js'
import { answerEthRpc, fixtureEthSource, offEthSource } from './eth-rpc.js'
import { noteOutcome } from './serve/tunnel-decided.js'
import { listenOnRoutes } from './serve/route-listeners.js'
import type { RoutePorts } from './serve/route-listeners.js'
import { ListenerRoutes } from './serve/route-of.js'
import { nameRecords } from './name-records.js'
import { nameOwner } from './name-owner.js'
import { namePayTo } from './name-pay-to.js'
import { dnslinkValuesOf } from './dnslink-values.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted } from './egress.js'
import { fixtureOwnerOf, fixtureRecipientOf } from './fixture-resolver.js'
import { heliosOnly } from '../ens/eth-net-selection.js'
import type { EthNetSelection } from '../resolution/eth-net-selection.js'
import { lightClientOnly } from './lookup-following.js'
import { PartitionSlots } from '../gateways/partition-slots.js'
import { FETCHES_PER_PARTITION, recordFetch } from './record-fetch.js'
import type { EthSource } from './eth-rpc.js'
import { testnetSources } from './testnets.js'
import { gnosisSources } from './gnosis-source.js'
import type { LightClientNetwork } from './chain-params.js'
import { createCheckpointAsker } from './checkpoint-asker.js'
import { createProtocolAsker } from './protocol-asker.js'
import { createSchemeAnswerer } from './scheme-answerer.js'
import type { CallCarrier, SchemeAnswerer } from './scheme-answerer.js'
import { viaOfRow } from './scheme-row.js'
import { throughRows } from './scheme-walk.js'
import type { SchemeReads } from './scheme-row.js'
import { acceptedRowSources, rowsOfClaim } from './scheme-row-source.js'
import type { SchemeRowSource } from './scheme-row-source.js'
import { BufferBudget } from './serve/buffer-budget.js'
import { hostIsUnder } from './serve/scheme-mount.js'
import type { SchemeMounter } from './serve/scheme-mount.js'
import { tunnelReadRefusal } from './tunnel-reads.js'
import type { SchemeClaim } from '../scheme-claims.js'

/** What a tunnel's websites are served from. `codeSites` is the table the reads of a principal's code mount in, with a cap of its own, so a principal that reads many CIDs evicts no website's proven mount, and a share of the proofs for each principal, so one that asks for names nobody serves holds one proof and not all four. */
interface TunnelSet { readonly registry: ProtocolRegistry, readonly chains: NameChains, readonly sites: Sites, readonly codeSites: Sites, readonly route: RoutePace, readonly eth: EthSource, readonly latch: TunnelLatch }

export interface LightClient {
  /** Throws a ResolutionError `not-synced` while the client cannot yet prove anything. */
  readonly provider: Eip1193Provider
  /** Logs and transactions of history older than `provider` proves, asked of the same servers through the same route and failover, unproven. */
  readonly serverReads: Eip1193Provider
  status: () => LightClientState
  /** Gives the client back: its timers, its WebAssembly and its place among the process's clients. Absent for a client that lives as long as the host. */
  readonly stop?: () => Promise<void>
}

export interface HostDeps {
  readonly fetch: WebFetch
  readonly resolveHost: (host: string) => Promise<readonly string[]>
  /**
   * The lookup the check of a CCIP-Read gateway judges a name by (`egress.ts`): the name relay's while it runs, which main answers
   * for (`relayed-addresses.ts`), and `resolveHost` while it does not. Left out, the check uses `resolveHost`.
   */
  readonly resolveForCheck?: (host: string) => Promise<readonly string[]>
  /** Whether the word of the installed reader behind row `row` counts as the check of its bytes, which only main knows (`readerWordCounts`); asked before a principal's code is read through the row (`byRows`). Left out, none counts. */
  readonly readerCounts?: (row: string) => Promise<boolean>
  readonly post: (message: FromHost) => void
  /** `route` a lane other than the shared client's: a tunnel, for the client that proves the names of the websites in that tunnel's profile, or the front, for the one that answers a page's reads while the shared client runs outside the tunnel; either reports nothing and has requests of its own. */
  readonly startLightClient: (config: LightClientConfig, fetch: WebFetch, report: (message: FromHost) => void, route?: ClientLane, pace?: LightClientPace, renewal?: CheckpointRenewal) => LightClient
  /** True only in a test build; fixture names are refused otherwise, whatever the config says. */
  readonly fixturesAllowed: boolean
  /** The DNS-tamper fallback's own egress (dns-fallback.ts), reached only
   * for a gateway in `config.unproxiedGateways` once `fetch` has failed it
   * transport-wise and a DNS-over-HTTPS answer disagreed with the system
   * resolver's. GET/HEAD only, no redirect. */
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
   * What leaves outside the tunnel while the whole browser is on it (`outside-fetch.ts`), for the Ethereum light client when the person
   * asked the nodes to run outside the tunnel (`HostConfig.ethereumOutside`). Absent in a host with no such path: the light client then
   * follows the tunnel.
   */
  readonly outside?: { readonly send: WebFetch, readonly resolveHost: (host: string) => Promise<readonly string[]> }
  /**
   * How the Ethereum light client reaches a server the person runs on this computer or their home network, at an address literal
   * they typed in (`local-rpc-fetch.ts`): Node sockets to that address, never a proxy and never a tunnel, on every route. Absent in a
   * host with no such path: a light client whose config names a local server then does not start.
   */
  readonly localFetch?: WebFetch
  /**
   * Where a Swarm chunk is checked against its address: a few worker threads, so a site read back from disk does not hold the thread
   * every protocol is served on (`chunk-check-pool.ts`). Absent in a host with none: each chunk is then checked in the thread that asks.
   */
  readonly chunkChecks?: ChunkCheckPool
}

export interface RunningHost {
  readonly server: Server
  readonly port: number
  /** The port of each tunnel's listener, for the tunnels the config named: a front of that tunnel's profile splices its connections to it, and a request on it is that tunnel's. */
  readonly routePorts: RoutePorts
  readonly fingerprint: string
  /** Answers `request`. When `cancelled` fires the work is stopped as far as it can be (the fetches of a read end), and the answer is whatever the stopped work ends with; one already cancelled is not begun. */
  answer: (request: HostRequest, cancelled?: AbortSignal) => Promise<HostReplies[HostRequest['kind']]>
  /** What main says a local node is doing. */
  node: (notice: NodeNotice) => void
  /** Whether a name service may be asked for an IPNS record after the IPFS node, from the next lookup. */
  ipfsLookup: (allowed: boolean) => void
  /** Main cleared what it kept of where each name's content lives, or replaced it: the pages spell names by these from the next one. */
  nameSchemes: (schemes: Readonly<Record<string, string>>) => void
  /** The person changed the load order: no mount made under the old one is served again, and the next one follows this. */
  loadOrder: (order: readonly LoadRow[]) => void
  /** The person changed their Ethereum nodes: no mount resolved under the old order is served again, and the next name is read through this one. */
  ethProviders: (providers: readonly EthProviderEntry[]) => void
  /** The rows of the groups of name resolvers changed: no mount made under the old list is served again, and the next name is asked of these. */
  nameResolvers: (resolvers: readonly NameChainEntry[]) => void
  /** The paths of the top-level domains changed: what the host holds is replaced. */
  namePaths: (paths: NamePaths) => void
  /** The paths of the top-level domains as the host holds them now. */
  readNamePaths: () => NamePaths
  /** The address schemes integrations claim changed: every address table the host reads serves, shows and words these from the next request. */
  protocolSchemes: (schemes: readonly unknown[]) => void
  /** Main's answer to a call the host made to an Ethereum node or an installed name resolver. */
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
  /** Main's answer to a test network's light client asking for a checkpoint. */
  checkpointGiven: (message: Extract<ToHost, { type: 'checkpoint-given' }>) => void
  /** What the shell says about the hosts it serves from a copy it keeps: the set of them, or the answer to a request it was handed. */
  shell: (message: ShellServes | RelayToHost) => void
}

/** The choice a request of the shell carries counts in the site's own partition only, as a page's request gets none outside it (`serve/server.ts`): a mount of a host that another site's page named would otherwise load it through a source the person chose for it elsewhere. */
function choiceIn (request: HostLoadChoice & { readonly host: string, readonly partition: string, readonly only?: unknown }): LoadChoice {
  if (request.partition === `https://${request.host}`) return choiceOfRequest(request)
  return choiceOfRequest({})
}

export async function startHost (config: HostConfig, deps: HostDeps): Promise<RunningHost> {
  if (deps.fixturesAllowed && config.fixtureGnosisClockMs !== undefined) pinGnosisClock(config.fixtureGnosisClockMs)
  const nodes = new NodeLinks(deps.post)
  const consent = new SourceConsent()
  const controls = { lookupService: config.ipfsNode?.lookupService !== false }
  let order = config.loadOrder ?? DEFAULT_LOAD_ORDER
  // `code`: the table is the one a principal's code reads in, which never reaches a gateway while the person's node is their IPFS source.
  const everySites: Array<{ readonly sites: Sites, readonly code: boolean, readonly registry: ProtocolRegistry }> = []
  const ethNodes = createEthNodes(config.ethProviders, deps.post)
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
  const answeredRoutes = new Set<AnsweredRoute>((config.tunnelsAnswered ?? []).filter((route) => ANSWERED_ROUTES.includes(route)))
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
      mount: async (scheme, name, partition, signal, progress, scope, via) => { admit(via); return await schemeAnswerer.mount(scheme, name, partition, signal, progress, scope, tunnel ?? 'direct', via, carrierOf(tunnel)) }
    }
  }
  const { protocols, lightClient, stores, route, ens, eth } = startProtocols(config, browserTunnel === undefined ? deps : { ...deps, fetch: browserTunnel.watching(deps.fetch) }, nodes, controls, ethNodes, rowReadsIn(undefined))
  // The installed name resolvers are asked through main the way the Ethereum nodes other than the light client are: one asker, so call ids never repeat.
  const names = createIntegrationNames(config.nameResolvers, ethNodes.asker)
  const livePaths = createLiveNamePaths(config.namePaths, (line) => { console.warn(line) })
  // The readers of this process (the URL fence, the server's check of a host, the guard of its lookups) ask the table the browser's readers ask, which holds the sets main sent.
  const followPaths = (): void => { NAME_ROUTER.setPaths(livePaths.current()) }
  followPaths()
  const fixtures = fixtureSeamOf(config, deps)
  const namesOn = (via: RoutePace, travels: FetchRoute): Parameters<typeof createNameChains>[2] => ({ ...(travels === 'direct' ? {} : { tunnel: travels }), ...(fixtures === undefined ? {} : { fixtures }), allowLoopback: loopbackAllowed(config, deps), budgetMs: () => paceOn(via).mountTimeoutMs, log: (line) => { console.warn(line) }, listWalk: postingWalks(travels, deps.post) })
  const chains = createNameChains(protocols, names, namesOn(route, 'direct'))
  const registry = new ProtocolRegistry(chains.protocols, chains.resolverOf)
  for (const source of acceptedRowSources(config.protocolRows)) registry.readers.add(source.handle)
  // The schemes integrations claim are read in every table this host holds: the registry's, each tunnel's, and the one the URL fence and the light client read.
  const schemeRows = createSchemeRows(config.protocolSchemes)
  const protocolAsker = createProtocolAsker(deps.post)
  // The pages of a claimed scheme are read from its row, through main, in whichever table the site's profile uses; a table in a tunnel reads them only where the person let integrations serve its sites, as every integration's pages are.
  // The server's own budget, so what a row's answers hold in memory (the chunks kept, an answer held whole) counts against the partition's share with the files it sends.
  const buffered = new BufferBudget()
  const schemeAnswerer = createSchemeAnswerer({ asker: protocolAsker, claimOf: schemeRows.claimOf, ...(config.protocolPartitionSalt === undefined ? {} : { salt: config.protocolPartitionSalt }), served: (address) => registry.addresses.servedUrl(address), budget: buffered })
  // Whether main says the word of the reader behind `row` counts: a host given no way to ask, a failed ask and a read stopped meanwhile are a word that does not count.
  const readerCounts = failingClosed(deps.readerCounts)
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
  /**
   * The mounts of a principal's code for a scheme whose protocol brings rows of the record type its addresses name: read by the first row the person has On in the order the code's table walks
   * (`codeOrderOf`) whose word counts, as that row, so the integration reads what that row reads and no other, and a tunnel's site is held to that row's own reach. A typed address names no row, and
   * an integration asked with none could read through a program on this computer whatever the person set that row to. The word of a row counts only while main says so (`readerCounts`: how the person's
   * Web3 Score providers rate the reader, the rule a page's `fetch` is held to); a row whose word does not count is passed over, and with none left the read is `unverifiable`. With no such row On
   * nothing is read; a scheme with no such rows is asked as before.
   */
  const byRows = (base: SchemeMounter, tunnel: TunnelRoute | undefined, walked: () => readonly LoadRow[]): SchemeMounter => ({
    mount: async (scheme, name, partition, signal, progress, scope) => {
      const claim = schemeRows.claimOf(scheme)
      const ofClaim = rowsOfClaim(acceptedRowSources(config.protocolRows), claim)
      if (ofClaim.length === 0) return await base.mount(scheme, name, partition, signal, progress, scope)
      const turnedOn = walked().filter((step) => step.mode === 'on').map((step) => ofClaim.find((each) => each.row === step.id)).filter((found): found is SchemeRowSource => found !== undefined)
      if (turnedOn.length === 0) throw new ResolutionError('unavailable', `no source you have turned on loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const source = await firstCounting(turnedOn, readerCounts, signal)
      if (source === undefined) throw new ResolutionError('unverifiable', `no source you have turned on that the providers you use rate above Level 1 loads ${scheme}://${name.slice(0, 80)} for a page's code`)
      const via = viaOfRow(source)
      const refused = tunnelReadRefusal(config, tunnel, via)
      if (refused !== undefined) throw refused
      return await schemeAnswerer.mount(scheme, name, partition, signal, progress, scope, tunnel ?? 'direct', via)
    }
  })
  schemeRows.follow(BUILTIN_ADDRESSES)
  schemeRows.follow(registry.addresses)
  // Its own pages spell a name the way the address bar does: by the scheme main kept from earlier runs, then by the row this host chose for it.
  const learned = new Map(Object.entries(config.nameSchemes ?? {}))
  registry.addresses.learnSchemes((name) => learned.get(name))
  // A top-level-domain name is shown by the source its records were tried on, which is known once a row is chosen for them, and as the bare name once they are found not to exist.
  const sitesOf = (of: ProtocolRegistry, via: RoutePace, travels: FetchRoute, code = false, tunnel?: TunnelOfTable, schemes?: SchemeMounter): Sites => {
    const made = new Sites(of, Date.now, () => paceOn(via).mountTimeoutMs, (host, row) => {
      const served = of.addresses.servedName(host)
      if (served?.namespace.startsWith('.') !== true) return
      // No row: the name's records were not found, so nothing is known of where its page would live and it is shown as the bare name, which is said only when it was shown otherwise.
      if (row === undefined) {
        if (learned.delete(served.name)) deps.post({ type: 'name-scheme', host: served.name, scheme: '' })
        return
      }
      const scheme = of.shownSchemeOfRow(row)
      if (scheme === undefined) return
      learned.set(served.name, scheme)
      deps.post({ type: 'name-scheme', host: served.name, scheme })
    }, (site, partition) => mustRemount(site, consent.pending(partition)), (partition, row) => consent.take(partition, row), code ? codeOrderOf(order, of.installedRows()) : order, code ? MAX_MOUNTS_PER_PRINCIPAL : undefined,
    // The reads of a principal's code are no page load: only a website's load is listed on the loading screen.
    code ? undefined : (progress, host, partition) => { postProgress(progress, host, partition, travels, deps.post) },
    code ? undefined : tunnel,
    // A principal's read of content is read from the row that serves the scheme, as a website's page is, with no row of a walk (as a typed address is). Who may mount what: the
    // host the read mounts is built here from a content id the host parsed itself, so the principal's code names neither a host nor a scheme, and the row asked is the scheme's
    // own claim, never one it names. In which partition: only its own, `code:<principal>` (`codeReadRefusal`), whose hash is the key the row is told; a partition a website could
    // be in is refused before any mount, and this table's mounts and slots are its own, so a read warms no name for a page and takes no page's slot.
    schemes === undefined ? undefined : code ? byRows(schemes, travels === 'direct' ? undefined : travels, () => codeOrderOf(order, of.installedRows())) : throughRows({ config, claimOf: schemeRows.claimOf, answerer: schemeAnswerer }, schemes, travels === 'direct' ? undefined : travels),
    code ? MAX_CONCURRENT_CODE_MOUNTS : undefined)
    everySites.push({ sites: made, code, registry: of })
    return made
  }
  const tunnelSet = (tunnel: TunnelRoute): TunnelSet => {
    let set = tunnelSets.get(tunnel)
    if (set === undefined) {
      const protocolsOf = startTunnelProtocols(config, deps, stores, nodes, controls, { ens, eth }, tunnel, rowReadsIn(tunnel))
      const tunnelChains = createNameChains(protocolsOf.protocols, names, namesOn(protocolsOf.route, tunnel))
      const tunnelRegistry = new ProtocolRegistry(tunnelChains.protocols, tunnelChains.resolverOf)
      for (const source of acceptedRowSources(config.protocolRows)) tunnelRegistry.readers.add(source.handle)
      schemeRows.follow(tunnelRegistry.addresses)
      set = { registry: tunnelRegistry, chains: tunnelChains, sites: sitesOf(tunnelRegistry, protocolsOf.route, tunnel, false, tunnelOfTable(protocolsOf.latch, tunnel), schemesIn(tunnel)), codeSites: sitesOf(tunnelRegistry, protocolsOf.route, tunnel, true, undefined, schemesIn(tunnel)), route: protocolsOf.route, eth: protocolsOf.eth, latch: protocolsOf.latch }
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
  const sites = new RoutedSites(sitesOf(registry, route, 'direct', false, browserTunnel === undefined ? undefined : tunnelOfTable(browserTunnel, 'browser'), schemesIn(undefined)), (tunnel) => tunnelSet(tunnel).sites)
  const codeSites = new RoutedSites(sitesOf(registry, route, 'direct', true, undefined, schemesIn(undefined)), (tunnel) => tunnelSet(tunnel).codeSites)
  const certificate = createRunCertificate()
  const fetchSlots = new PartitionSlots(Number.MAX_SAFE_INTEGER, FETCHES_PER_PARTITION)
  const shell = new ShellRelay({ post: deps.post, ownReadToken: config.shell?.ownReadToken })
  shell.setServed(config.shell?.origins ?? [])
  const listeners = new ListenerRoutes()
  const server = createVerifierServer(registry, sites, certificate, undefined, { direct: route, tunnel: (tunnel) => tunnelSet(tunnel).route, listeners }, consent, (held) => { deps.post({ type: 'source-held', ...held }) }, shell, async (scheme, written, signal, scope, partition) => await schemeAnswerer.canonical(scheme, written, signal, scope, partition), buffered, readerCounts)
  server.once('close', () => { shell.dispose(); deps.chunkChecks?.close() })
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

  const provenanceOf = (host: string, { site, resolver, nameRow, mountedAt, candidates, recordTypes, crossCheck }: SiteRecord, of: ProtocolRegistry): SiteProvenance =>
    ({ host, resolver, ...(nameRow !== undefined && { nameRow }), ...(site.servedFrom?.source !== undefined && { source: schemeSourceFor(site.servedFrom.source) ?? sourceOf(site.servedFrom.source, of.installedRows()) }), ...(site.root !== undefined && { root: site.root }), pointers: site.pointers, ddoc: site.ddoc(), mountedAt, ...(site.servedFrom !== undefined && { servedFrom: clampServedFrom(site.servedFrom) }), rows: clampRows(candidates.map((candidate) => ({ row: candidate.row, record: recordTypeOf(candidate.record) ?? candidate.record.type }))), recordTypes: recordTypes.slice(0, MAX_LOAD_ROWS), ...(crossCheck !== undefined && { crossCheck: crossCheck.report() }) })

  const checkpointAsker = createCheckpointAsker(deps.post)
  const testnetSourceOf = testnetSources(config, deps, checkpointAsker)
  const gnosisSourceOf = gnosisSources(config, deps, checkpointAsker)
  /** What answers a page's read of Ethereum on a route: a test build's endpoint when it names one, else the light client of that route. A test network has its own (`testnets.ts`), and so has Gnosis Chain (`gnosis-source.ts`). */
  const ethSourceOf = (tunnel: TunnelRoute | undefined, network: LightClientNetwork | undefined): EthSource => {
    if (network === 'gnosis') return gnosisSourceOf(tunnel)
    if (network !== undefined && network !== 'mainnet') return ETH_TEST_NETWORKS.includes(network) ? testnetSourceOf(network, tunnel) : offEthSource(`${String(network)} is not a network this browser reads`)
    if (config.fixtureEthRpc !== undefined && deps.fixturesAllowed) return fixtureEthSource(config.fixtureEthRpc, tunnel === undefined ? deps.fetch : deps.routedFetch(tunnel))
    return tunnel === undefined ? eth : tunnelSet(tunnel).eth
  }

  const keep = keepDepsOf(config, deps.fetch, nodes.to(IPFS_NODE_IDENTITY, IPFS_NODE_WORDS))

  /**
   * The nodes a name's account is asked of. On the direct route, the person's order, with the light client of the route among them when it runs. For a tunnel's websites only the
   * tunnel's own light client, whatever nodes the person ordered, as it alone proves their names: a node main reaches would leave by another route.
   */
  const payToNodes = (tunnelled: TunnelSet | undefined): EthNetSelection => {
    if (tunnelled !== undefined) return lightClientOnly(tunnelled.eth.provider, tunnelled.eth.ccipRequest)
    return lightClient === undefined && !ethNodes.hasNodes() ? heliosOnly(eth.provider) : ethNodes.selection(lightClient === undefined ? undefined : eth.provider, eth.ccipRequest)
  }

  const answer = async (request: HostRequest, cancelled?: AbortSignal): Promise<HostReplies[HostRequest['kind']]> => {
    cancelled?.throwIfAborted()
    switch (request.kind) {
      case 'status': return lightClient?.status() ?? { state: 'off' }
      case 'eth-rpc': return await answerEthRpc(request, ethSourceOf(request.route, request.network), cancelled)
      case 'name-records': return await nameRecords(request, request.route === undefined ? registry : tunnelSet(request.route).registry, cancelled)
      case 'name-outcome': {
        if (typeof request.host !== 'string') throw new Error('not a host name')
        const outcome = await chainsOf(request.route).outcome(request.host, cancelled)
        noteOutcome(request.host, request.route, outcome)
        return outcome
      }
      case 'name-owner': {
        const fixtures = deps.fixturesAllowed ? config.fixtures : undefined
        const held = fixtures === undefined ? undefined : fixtures[request.name.toLowerCase()]
        return await nameOwner(request, {
          ethNet: heliosOnly((request.route === undefined ? eth : tunnelSet(request.route).eth).provider),
          registry: request.route === undefined ? registry : tunnelSet(request.route).registry,
          ...(held === undefined ? {} : { fixture: () => fixtureOwnerOf(held) })
        }, cancelled)
      }
      case 'name-pay-to': {
        const fixtures = deps.fixturesAllowed ? config.fixtures : undefined
        const tunnelled = request.route === undefined ? undefined : tunnelSet(request.route)
        return await namePayTo(request, {
          ethNet: payToNodes(tunnelled),
          registry: tunnelled?.registry ?? registry,
          budgetMs: () => paceOn(tunnelled?.route ?? route).mountTimeoutMs,
          ...(fixtures === undefined ? {} : { fixture: (name: string, coinType: number) => { const held = fixtures[name.toLowerCase()]; return held === undefined ? undefined : fixtureRecipientOf(held, coinType) } })
        }, cancelled)
      }
      case 'dnslink-values': {
        const fetch = request.route === undefined ? deps.fetch : deps.routedFetch(request.route)
        return await dnslinkValuesOf(request, dohTxtResolver(config.dnsOverHttps, allowlisted(config.dnsOverHttps, fetch, 'DNS-over-HTTPS'), request.route === undefined ? route : tunnelSet(request.route).route), cancelled)
      }
      case 'ipfs-get': return await ipfsGet(request, codeSites, cancelled)
      case 'ipfs-folder': return await ipfsFolder(request, codeSites, cancelled)
      case 'record-fetch': return await recordFetch(request, codeSites, fetchSlots, registryOf(request.route).installedRows(), readerCounts, cancelled)
      case 'name-forget': {
        if (typeof request.host !== 'string' || request.host.length === 0 || request.host.length > MAX_HOST_CHARS) throw new Error('not a host name')
        forgetWalks(request.host)
        return { forgotten: everySites.reduce((total, kept) => total + kept.sites.forgetHost(request.host), 0) }
      }
      case 'ipfs-pin': return await ipfsPin(request, keep, cancelled)
      case 'ipfs-pins': return await ipfsPins(request, keep, cancelled)
      case 'ipfs-publish': return await ipfsPublish(request, keep, cancelled)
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
    node: (notice) => { nodes.notice(notice) },
    ipfsLookup: (allowed) => { controls.lookupService = allowed },
    nameSchemes: (schemes) => {
      learned.clear()
      for (const [name, scheme] of Object.entries(schemes)) learned.set(name, scheme)
    },
    gatherReply: (message) => { stores.gather.reply(message) },
    protocolReply: (message) => { protocolAsker.reply(message) },
    tunnelAnswered: (route) => {
      if (!ANSWERED_ROUTES.includes(route)) return
      answeredRoutes.add(route)
      latchOf(route === 'browser' ? undefined : route)?.answeredThrough()
    },
    tunnelForgotten: (route) => {
      if (!ANSWERED_ROUTES.includes(route)) return
      answeredRoutes.delete(route)
      latchOf(route === 'browser' ? undefined : route)?.forget()
    },
    callProgress: (message) => { ethNodes.asker.progress(message); stores.gather.progress(message); protocolAsker.progress(message) },
    checkpointGiven: (message) => { checkpointAsker.reply(message) },
    loadOrder: (next) => {
      order = next
      for (const { sites: table, code, registry: of } of everySites) table.setOrder(code ? codeOrderOf(next, of.installedRows()) : next)
    },
    ethProviders: (providers) => {
      ethNodes.set(providers)
      // A name resolved through a node the person has since moved is not served again: the walks kept are dropped, and the mounts are made anew, under the order as it is.
      forgetWalks()
      for (const { sites: table, code, registry: of } of everySites) table.setOrder(code ? codeOrderOf(order, of.installedRows()) : order)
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
      if (moved.size > 0) for (const { sites: table } of everySites) { table.forgetWhere((host) => hostIsUnder(host, moved)); table.forgetServedVia(left) }
    },
    codeReply: (reply) => { ethNodes.asker.reply(reply) },
    shell: (message) => {
      if (message.type === 'shell-serves') shell.setServed(message.origins)
      else shell.receive(message)
    }
  }
}
