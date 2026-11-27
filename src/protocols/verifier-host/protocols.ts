// The protocols the verifier host runs, each given the one way it may reach
// the network. Adding a built-in protocol is a descriptor in ../builtin.ts
// and its providers here; nothing else in the host changes.

import { defineProtocol } from '../protocol.js'
import { namespacesOf } from '../protocol.js'
import type { LoadSource, Protocol, ProtocolDescriptor } from '../protocol.js'
import { RESOLVER_TITLES, ResolutionError } from '../resolution/records.js'
import type { NameResolver } from '../resolution/providers.js'
import { ENS } from '../ens/descriptor.js'
import { createEnsResolver } from '../ens/resolver.js'
import { reportingEthWait } from './eth-wait.js'
import { createEthNodes } from './eth-nodes.js'
import type { EthNodes } from './eth-nodes.js'
import type { CcipRequest, Eip1193Provider } from '../ens/resolver.js'
import { OG } from '../og/descriptor.js'
import { createOgResolver } from '../og/resolver.js'
import type { SequenceStore, VerifiedIpnsRecord } from '../ipfs/ipns.js'
import { RecentRecords } from './kept-names.js'
import { createIpfsGatherer, LOCAL_NODE_BLOCK_RETRY } from '../ipfs/gatherer.js'
import type { IpfsGathererOptions } from '../ipfs/gatherer.js'
import { nodeSource } from './ipfs-sources.js'
import { ipfsProtocol, ipfsProtocolOf } from '../ipfs/protocol.js'
import type { FeedIndexStore } from '../swarm/feed.js'
import { swarmProtocol } from '../swarm/protocol.js'
import { ethfsProtocol } from '../ethfs/protocol.js'
import { NO_WEB3_READS, web3Row } from './web3-row.js'
import type { Web3Reads } from './web3-row.js'
import type { DataGatherer } from '../resolution/providers.js'
import { dohAddressResolver, dohTxtResolver } from './doh.js'
import { allowlisted, DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
import type { CcipDeps } from './egress.js'
import { withDnsFallback } from './dns-fallback.js'
import { lazyLightClient } from './lazy-light-client.js'
import { createFixtureResolver } from './fixture-resolver.js'
import { ipfsEndpointRows, swarmEndpointRows } from './endpoint-sources.js'
import type { EndpointTransport } from './endpoint-fence.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import { createGatherAsker } from './gather-asker.js'
import type { GatherAsker } from './gather-asker.js'
import { gatherRows } from './integration-source.js'
import type { ByteBudget } from './record-source.js'
import { BufferBudget } from './serve/buffer-budget.js'
import type { HostConfig, LightClientConfig } from './protocol.js'
import { NodeUnavailable } from './node-link.js'
import type { NodeLink, NodeLinks } from './node-link.js'
import { IPFS_NODE_IDENTITY, IPFS_NODE_WORDS, PARTITION_HEADER } from '../ipfs-node/protocol.js'
import { partitionStoreKey } from './partition-key.js'
import { SWARM_NODE_IDENTITY, SWARM_NODE_WORDS } from '../swarm-node/protocol.js'
import type { Fetch } from '../gateways/gateways.js'
import type { HostDeps, LightClient } from './service.js'
import { lightClientPace, paceOn, routeFor } from './pace.js'
import { DIRECT_ROUTE } from '../route-pace.js'
import type { RoutePace } from '../route-pace.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'
import { lightClientFetch } from './light-client/lane-fetch.js'
import { SwarmChunkDatabase } from './swarm-chunk-database.js'
import { keptIn } from './swarm-chunk-memory.js'

export interface RunningProtocols {
  /** In the order their providers are tried. */
  readonly protocols: readonly Protocol[]
  /** The `.eth` protocol among them, which a tunnel-profile website shares when the light client runs outside the tunnel. */
  readonly ens: Protocol
  /** The `.og` protocol among them, shared the same way. */
  readonly og: Protocol
  readonly lightClient: LightClient | undefined
  /** What answers a page's read of Ethereum on the direct route: the same light client and the same CCIP-Read fence as a `.eth` name's, unless that client leaves outside the whole browser's tunnel, when a client of its own that leaves by the tunnel answers. */
  readonly eth: EthSource
  readonly stores: SharedStores
  /** The IPFS node's row alone, on the direct route: what reads back the bytes an add stored, so the read-back never walks the person's load order. Absent when the person reads IPFS from gateways. */
  readonly nodeGatherer?: DataGatherer
  /** The route the host's own requests travel: slower than a direct connection when the whole browser is on a tunnel. */
  readonly route: RoutePace
}

/** What both routes keep across the host's life: the newest IPNS record and feed update seen, which must only ever move forward whichever route saw it, and the room the files a record's server sent, read whole, may take together. */
export interface SharedStores {
  readonly ipnsSequences: SequenceStore
  /** The signed record each IPNS lookup checked, remembered a moment so that a page's read of a name can have it kept (`ipns-keeping.ts`). */
  readonly ipnsRecords: RecentRecords
  readonly swarmFeedIndexes: FeedIndexStore
  readonly recordBytes: ByteBudget
  /** The verified Swarm chunks kept on disk, opened at the first mount in a partition; absent when the profile gave no place for them. */
  readonly swarmChunks?: SwarmChunkDatabase
  /** The calls to sources that run as pages, which main answers: one for both routes, since the answers are matched by number. */
  readonly gather: GatherAsker
}

export function sequenceStore (initial: Readonly<Record<string, string>>, post: HostDeps['post'], recent?: RecentRecords): SequenceStore {
  const highest = new Map<string, bigint>()
  for (const [key, value] of Object.entries(initial)) {
    if (/^\d+$/.test(value)) highest.set(key, BigInt(value))
  }
  return {
    highest: (key) => highest.get(key),
    ...(recent !== undefined && { seen: (record: VerifiedIpnsRecord) => { recent.add(record) } }),
    record: (key, sequence) => {
      const current = highest.get(key)
      if (current !== undefined && sequence <= current) return
      highest.set(key, sequence)
      post({ type: 'ipns-sequence', key, sequence: sequence.toString() })
    }
  }
}

export function feedIndexStore (initial: Readonly<Record<string, string>>, post: HostDeps['post']): FeedIndexStore {
  const highest = new Map<string, bigint>()
  for (const [feed, value] of Object.entries(initial)) {
    if (/^\d+$/.test(value)) highest.set(feed, BigInt(value))
  }
  return {
    highest: (owner, topic) => highest.get(`${owner}/${topic}`),
    record: (owner, topic, index) => {
      const feed = `${owner}/${topic}`
      const current = highest.get(feed)
      if (current !== undefined && index <= current) return
      highest.set(feed, index)
      post({ type: 'swarm-feed-index', feed, index: index.toString() })
    }
  }
}

/** What answers a name of `protocol` when the light client that would prove it is off or refused: `unavailable`, with the reason in words. */
export function offResolver (reason: string, protocol: ProtocolDescriptor = ENS): NameResolver {
  return {
    id: protocol.id,
    title: protocol.id === OG.id ? RESOLVER_TITLES.og : RESOLVER_TITLES.ens,
    namespaces: namespacesOf(protocol),
    resolve: async () => { throw new ResolutionError('unavailable', reason) }
  }
}

/** The ENS resolver of a host whose light client does not run: `over` the person's nodes while there are any, and `off`, which says why none can answer, when there are not. */
export function ensOrOff (over: NameResolver, off: NameResolver, hasNodes: () => boolean): NameResolver {
  return { id: 'ens', title: RESOLVER_TITLES.ens, namespaces: ['.eth'], unprovenAnswerBy: (outcome) => over.unprovenAnswerBy?.(outcome), resolve: async (host, signal, report, options) => await (hasNodes() ? over : off).resolve(host, signal, report, options) }
}

/** What the light client gives `.og`: its proven provider and the unproven reads of its servers, or why it does not run. */
export type OgLightClient =
  | { readonly off: string }
  | { readonly provider: Eip1193Provider, readonly servers?: Eip1193Provider | undefined }

/** The reason given when the host has no light client and main said nothing more. */
export const LIGHT_CLIENT_NOT_RUNNING = 'Helios, the Ethereum light client, is not running, so no .eth or .og name can be verified'

/** A test build's fixture resolver of the names under `protocol`'s top-level domain, asked before any other; none in any other build. */
export function fixturesOf (config: HostConfig, deps: HostDeps, protocol: ProtocolDescriptor): NameResolver[] {
  const [namespace] = namespacesOf(protocol)
  if (config.fixtures === undefined || !deps.fixturesAllowed || namespace === undefined) return []
  return [createFixtureResolver(config.fixtures, namespace, deps.post)]
}

/**
 * `.og`: a test build's fixture names, then the resolver the light client allows, or the one that says why it cannot answer. Only the light client is asked,
 * never the other Ethereum nodes of the person's order: the resolver counts a log as proven only when the light client returned it. Its wait is reported as
 * a read of Ethereum, since the light client answers it in this process.
 */
export function ogProtocol (config: HostConfig, deps: HostDeps, client: OgLightClient): Protocol {
  const real = 'off' in client ? offResolver(client.off, OG) : reportingEthWait({ ...createOgResolver({ provider: client.provider, servers: client.servers }), title: RESOLVER_TITLES.og }, deps.post)
  return defineProtocol(OG, { resolvers: [...fixturesOf(config, deps, OG), real] })
}

/** What the shell can change while the host runs. */
export interface HostControls {
  /** Whether a name service may be asked for an IPNS record after the IPFS node. */
  lookupService: boolean
}

function startIpfs (config: HostConfig, deps: HostDeps, node: NodeLink | undefined, controls: HostControls, stores: SharedStores, route: RoutePace): { readonly protocol: Protocol, readonly node?: DataGatherer } {
  const dohFetch = allowlisted(config.dnsOverHttps, deps.fetch, 'DNS-over-HTTPS')
  // A251 (docs/open-questions.md): only for a gateway main found to have no
  // proxy in front of it, and only once net.fetch has already failed it
  // transport-wise, this reaches it directly instead -- everything else
  // (name services, a proxied gateway, an ordinary HTTP failure) is
  // unaffected and still goes through `deps.fetch` alone.
  const reach = withDnsFallback(config.unproxiedGateways, {
    fetch: deps.fetch,
    direct: deps.directFetch,
    systemAddresses: deps.resolveHost,
    dohAddresses: dohAddressResolver(config.dnsOverHttps, dohFetch),
    log: (line) => { console.error(`[verifier] ${line}`) }
  })
  const gatewayFetch = allowlisted([...config.gateways, ...config.ipnsNameServices], reach, 'the IPFS gatherer')
  const common = { resolveTxt: dohTxtResolver(config.dnsOverHttps, dohFetch, route), ipnsSequences: stores.ipnsSequences, route }
  const viaGateways = {
    fetch: async (url: string, init: Parameters<Fetch>[1]) => await gatewayFetch(url, init),
    gateways: config.gateways,
    ipnsNameServices: config.ipnsNameServices,
    ...common
  }
  const installed = ipfsEndpointRows(config.endpointSources, { transport: endpointTransport(config, deps), allowLoopback: loopbackAllowed(config, deps), route, resolveTxt: common.resolveTxt, ipnsSequences: stores.ipnsSequences })
  if (config.ipfsNode === undefined || node === undefined) return { protocol: ipfsProtocol(viaGateways, installed) }
  const nameServiceFetch = allowlisted(config.ipnsNameServices, reach, 'the IPFS gatherer')
  const nodeRow = ipfsNodeSource({ config, ipfsNode: config.ipfsNode, node, nodeFetch: allowlisted([config.ipfsNode.endpoint], deps.fetch, 'the IPFS node'), nameServiceFetch, common, controls, nodeRoute: nodeRouteOf(config, route) })
  return {
    protocol: ipfsProtocolOf({
      node: nodeRow,
      gateways: createIpfsGatherer(viaGateways)
    }, common.resolveTxt, installed),
    node: nodeRow
  }
}

/** How a source an installed integration brought is reached on the direct route: the way a CCIP-Read request of a page is, through the browser's proxy or tunnel when one applies. */
export function endpointTransport (config: HostConfig, deps: HostDeps): EndpointTransport {
  return { directFetch: deps.directFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/** The lookup the check of an address the host reaches by itself judges a name by: the name relay's while it runs, which main answers for (`relayed-addresses.ts`), the host's own otherwise. */
function checkLookup (deps: HostDeps): HostDeps['resolveHost'] {
  return deps.resolveForCheck ?? deps.resolveHost
}

/** The route a local node's reads wait for: the host's route when the node runs through the tunnel, a direct connection's otherwise. */
export function nodeRouteOf (config: HostConfig, route: RoutePace): RoutePace {
  return config.nodesRouted === true ? route : DIRECT_ROUTE
}

/** What reading IPFS from the node needs, for the websites that share the direct route and for those in the tunnel profile alike. */
export interface IpfsFromNode {
  readonly config: HostConfig
  readonly ipfsNode: NonNullable<HostConfig['ipfsNode']>
  readonly node: NodeLink
  /** Reads the node's own endpoint on loopback; never carried by a tunnel. */
  readonly nodeFetch: Fetch
  /** Asked for an IPNS record after the node, when the lookup service is allowed. */
  readonly nameServiceFetch: Fetch
  readonly common: Pick<IpfsGathererOptions, 'resolveTxt' | 'ipnsSequences' | 'route'>
  /** The route the node's reads wait for: the node's own network, which is direct unless the node runs through the tunnel. */
  readonly nodeRoute: RoutePace
  readonly controls: HostControls
  /** Why the node must not serve, in words, when something other than the node's own state says so. */
  readonly refusal?: () => string | undefined
}

/** The row `ipfs-node`: the node's own endpoint answers blocks and records; a name service is still asked for a record after it. */
export function ipfsNodeSource (parts: IpfsFromNode): DataGatherer {
  const { config, ipfsNode, node, controls } = parts
  const nodeOrigin = new URL(ipfsNode.endpoint).origin
  const nodeRead = node.reading(parts.nodeFetch)
  const viaNode = {
    fetch: async (url: string, init: Parameters<Fetch>[1]) => await (new URL(url).origin === nodeOrigin ? nodeRead(url, init) : parts.nameServiceFetch(url, init)),
    gateways: [ipfsNode.endpoint],
    // With the lookup service off, nothing third-party is asked for a record either, so "only the IPFS network is asked" is true.
    ipnsNameServices: () => controls.lookupService ? config.ipnsNameServices : [],
    localNode: true,
    ...(ipfsNode.retryWaitMs !== undefined && { limits: { blockRetry: { ...LOCAL_NODE_BLOCK_RETRY, waitMs: ipfsNode.retryWaitMs } } }),
    storeKey: { header: PARTITION_HEADER, key: (partition: string) => partitionStoreKey(ipfsNode.partitionSalt, partition) },
    ...parts.common,
    route: parts.nodeRoute
  }
  return nodeSource({
    gatherer: createIpfsGatherer(viaNode),
    ready: async (signal) => {
      const refused = parts.refusal?.()
      if (refused !== undefined) throw new Error(refused)
      try {
        await node.ensure(signal)
      } catch (error) {
        throw error instanceof NodeUnavailable ? new Error(error.why) : error
      }
    }
  })
}

function startSwarm (config: HostConfig, deps: HostDeps, node: NodeLink | undefined, stores: SharedStores, route: RoutePace): Protocol {
  const endpointFetch = allowlisted(config.swarmEndpoints, deps.fetch, 'the Swarm gatherer')
  const read: Fetch = async (url, init) => await endpointFetch(url, init)
  const log = (line: string): void => { console.error(`[verifier] ${line}`) }
  return swarmProtocol({
    fetch: config.swarmNode === true && node !== undefined ? node.reading(read) : read,
    endpoints: config.swarmEndpoints,
    route: config.swarmNode === true && node !== undefined ? nodeRouteOf(config, route) : route,
    feedIndexes: stores.swarmFeedIndexes,
    log,
    ...(stores.swarmChunks !== undefined && keptIn(stores.swarmChunks, '', deps.chunkChecks)),
    ...(deps.chunkChecks !== undefined && { checker: deps.chunkChecks }),
    ...(config.swarmNode === true && node !== undefined && { beforeMount: node.ensure, ...(config.swarmSwitchedOff === true && { holdMounts: true }) })
  }, swarmEndpointRows(config.endpointSources, { transport: endpointTransport(config, deps), allowLoopback: loopbackAllowed(config, deps), route, feedIndexes: stores.swarmFeedIndexes, log }))
}

/**
 * Where the light client and CCIP-Read leave: through the tunnel's front while the whole browser is on it, unless the person asked them to run
 * outside the tunnel and this host has the path for it. `pace` is the route their waits are stretched for.
 */
export function ethereumRoute (config: HostConfig, deps: HostDeps, tunnel: RoutePace): { readonly web: HostDeps['fetch'], readonly ccip: CcipDeps, readonly pace: RoutePace, readonly outside: boolean } {
  const outside = config.ethereumOutside === true && config.front !== undefined ? deps.outside : undefined
  if (outside !== undefined) return { web: outside.send, ccip: { directFetch: deps.ccipFetch, fetch: outside.send, resolveHost: outside.resolveHost, direct: true }, pace: DIRECT_ROUTE, outside: true }
  return { web: deps.fetch, ccip: pageCcipDeps(config, deps), pace: tunnel, outside: false }
}

/**
 * The route of a CCIP-Read request a website's page caused: the browser's, so through the tunnel while the whole browser is on it. The path outside the tunnel is
 * for the light client and for the lookups of a name's own resolver; a URL a page's contract chose is fetched from where the page itself would be, and its name
 * is judged by the lookup of the check (`checkLookup`), so the one the proxy resolves is the one the fence saw.
 */
export function pageCcipDeps (config: HostConfig, deps: HostDeps): CcipDeps {
  return { directFetch: deps.ccipFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/**
 * What answers a page's read while the shared client proves names outside the tunnel: a client of its own, started at the first read,
 * whose requests leave by the front like any other of the whole browser's. A name's proof may show this computer's address (the setting
 * says so); the addresses and contracts a page asks about must not, and nor must the URLs its calls' offchain lookups name.
 */
function readsThroughFront (config: HostConfig, light: LightClientConfig, deps: HostDeps, tunnel: RoutePace): EthSource {
  const reach = lightClientFetch(light, deps.fetch, deps.localFetch, 'the light client')
  if ('off' in reach) return offEthSource(`the Ethereum servers set in Settings cannot be used: ${reach.off}`)
  const { provider, status } = lazyLightClient(() => deps.startLightClient(light, reach.send, () => {}, 'front', { ...lightClientPace(paceOn(tunnel)), startAfterMs: 0 }))
  const ccip = pageCcipDeps(config, deps)
  return { provider, status, ccipRequest: async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal), by: 'helios' }
}

/** `.eth` and `.og`, the names the light client proves: ENS over the person's Ethereum nodes, the light client among them, and `.og` over the light client alone. */
function startNames (config: HostConfig, deps: HostDeps, tunnel: RoutePace, nodes: EthNodes): { ens: Protocol, og: Protocol, lightClient: LightClient | undefined, eth: EthSource } {
  const resolvers: NameResolver[] = fixturesOf(config, deps, ENS)
  const route = ethereumRoute(config, deps, tunnel)
  const ccipRequest: CcipRequest = async (parameters, signal) => await guardedCcipRequest(parameters, route.ccip, DEFAULT_CCIP_LIMITS, signal)
  /** The resolver over the person's nodes in their order, the light client among them when it runs. A name is allowed what a mount is, shared out among the nodes. */
  const resolverOver = (lightClient: LightClient | undefined): NameResolver => createEnsResolver({
    ethNet: nodes.selection(lightClient?.provider, ccipRequest),
    budgetMs: () => paceOn(tunnel).mountTimeoutMs,
    log: (line) => { console.error(`[verifier] ${line}`) }
  })
  /** The light client does not run: a name is still read by the nodes of the person's order, and says why it cannot be verified when there is none. */
  const withoutLightClient = (why: string): { ens: Protocol, og: Protocol, lightClient: undefined, eth: EthSource } => {
    const off = offResolver(why)
    const over = resolverOver(undefined)
    resolvers.push(ensOrOff(over, off, nodes.hasNodes))
    return { ens: defineProtocol(ENS, { resolvers }), og: ogProtocol(config, deps, { off: why }), lightClient: undefined, eth: offEthSource(why) }
  }
  if (config.lightClient === undefined) return withoutLightClient(config.lightClientOff ?? LIGHT_CLIENT_NOT_RUNNING)
  const reach = lightClientFetch(config.lightClient, route.web, deps.localFetch, 'the light client')
  if ('off' in reach) {
    // Main logs a failed status once per reason, and shows it on the status page and in a report; the host prints nothing for this one.
    const why = `the Ethereum servers set in Settings cannot be used: ${reach.off}`
    deps.post({ type: 'status', status: { state: 'failed', reason: why, retryAt: undefined } })
    return withoutLightClient(why)
  }
  const lightClient = deps.startLightClient(config.lightClient, reach.send, deps.post, undefined, lightClientPace(paceOn(route.pace)))
  // Helios runs in this process, so the resolver asks it directly when it is the person's first node; the wait is still reported, as a call of the code would be. A node main reaches is a call of the code that main records itself.
  resolvers.push(reportingEthWait(resolverOver(lightClient), deps.post, nodes.heliosFirst))
  // `route.ccip` is the outside path only when the light client runs outside, and then the page's reads are answered by a client that leaves by the front (`pageCcipDeps`), never by this one.
  const eth: EthSource = route.outside ? readsThroughFront(config, config.lightClient, deps, tunnel) : { provider: lightClient.provider, status: lightClient.status, ccipRequest, by: 'helios' }
  return { ens: defineProtocol(ENS, { resolvers }), og: ogProtocol(config, deps, { provider: lightClient.provider, servers: lightClient.serverReads }), lightClient, eth }
}

/** The EthFS protocol: a file named by a record or an `eth://` address is read from the Ethereum nodes the person ordered, the light client among them when it runs. */
function startEthfs (nodes: EthNodes, lightClient: LightClient | undefined, tunnel: RoutePace): Protocol {
  return ethfsProtocol({ ethNet: nodes.selection(lightClient?.provider), budgetMs: () => paceOn(tunnel).mountTimeoutMs, log: (line) => { console.error(`[verifier] ${line}`) } })
}

/** `protocol` with the rows of the sources installed integrations brought that run as pages: the names protocol serves them, as it does the rows of a website's own server. */
export function withGatherSources (protocol: Protocol, rows: readonly LoadSource[]): Protocol {
  return rows.length === 0 ? protocol : defineProtocol(protocol.descriptor, { resolvers: protocol.resolvers, sources: [...protocol.sources, ...rows] })
}

/** How a website's own server named by a record is reached: the way a CCIP-Read request is, with the check's lookup. */
export function recordTransport (config: HostConfig, deps: HostDeps) {
  return { directFetch: deps.recordFetch, fetch: deps.fetch, resolveHost: checkLookup(deps), direct: config.ccipDirect, farEnd: config.front !== undefined }
}

/** The `.eth` protocol with the rows `https` and `http`: a website's own server, dialled at the address the fence checked. Under a proxy or the tunnel an `https` server goes by name and an `http` one only when it is an IP literal. Never outside the tunnel. */
function withRecords (config: HostConfig, deps: HostDeps, protocol: Protocol, stores: SharedStores): Protocol {
  const transport = recordTransport(config, deps)
  // A proxy for plain HTTP is its own question: one that applies to `http:` alone is not gone around because none applies to `https:`.
  const named = withRecordSources(protocol, transport, loopbackAllowed(config, deps), stores.recordBytes, { ...transport, direct: config.recordHttpDirect === true })
  return withGatherSources(named, gatherRows(config, stores.gather, stores.recordBytes))
}

/** `web3`: what the Web3 row asks of the integration that serves `web3://` addresses, read each time a contract is opened. */
export function startProtocols (config: HostConfig, deps: HostDeps, nodes?: NodeLinks, controls: HostControls = { lookupService: config.ipfsNode?.lookupService !== false }, ethNodes: EthNodes = createEthNodes(config.ethProviders, deps.post), web3: () => Web3Reads = () => NO_WEB3_READS): RunningProtocols {
  const route = routeFor(config.front !== undefined)
  const names = startNames(config, deps, route, ethNodes)
  const ipfsNode = nodes?.to(IPFS_NODE_IDENTITY, IPFS_NODE_WORDS)
  const swarmNode = nodes?.to(SWARM_NODE_IDENTITY, SWARM_NODE_WORDS)
  const ipnsRecords = new RecentRecords()
  const stores: SharedStores = {
    ipnsSequences: sequenceStore(config.ipnsSequences, deps.post, ipnsRecords),
    ipnsRecords,
    swarmFeedIndexes: feedIndexStore(config.swarmFeedIndexes, deps.post),
    recordBytes: new BufferBudget(),
    gather: createGatherAsker(deps.post),
    ...(config.swarmChunks !== undefined && { swarmChunks: new SwarmChunkDatabase({ ...config.swarmChunks, log: (line) => { console.error(`[verifier] ${line}`) } }) })
  }
  const ipfs = startIpfs(config, deps, ipfsNode, controls, stores, route)
  return {
    protocols: [withGatherSources(withRecords(config, deps, names.ens, stores), [web3Row(web3)]), names.og, ipfs.protocol, startSwarm(config, deps, swarmNode, stores, route), startEthfs(ethNodes, names.lightClient, route)],
    ens: names.ens,
    og: names.og,
    lightClient: names.lightClient,
    eth: names.eth,
    stores,
    ...(ipfs.node !== undefined && { nodeGatherer: ipfs.node }),
    route
  }
}
