// The protocols a website in a tunnel's profile is served from, one set for each tunnel. They share no network path with the
// ones every other website uses (`protocols.ts`), nor with the other tunnel's: each fetch they make is the routed fetch of
// their tunnel (`routed-fetch.ts`), and the name is proved by a light client of their own whose requests ride it too. A local node is asked only when `tunnelSitesReadNodes` says, for this tunnel, its
// traffic does not betray the site; otherwise the site's IPFS is read from gateways, through the tunnel, only after the
// person's yes. A tunnel that is down fails every fetch; nothing here has another way out to fall back to.

import { defineProtocol } from '../protocol.js'
import type { LoadSource, Protocol } from '../protocol.js'
import { ResolutionError } from '../resolution/records.js'
import type { DataGatherer, NameResolver } from '../resolution/providers.js'
import { ENS } from '../ens/descriptor.js'
import { createEnsResolver } from '../ens/resolver.js'
import { heliosOnly } from '../ens/eth-net-selection.js'
import { lightClientOnly } from './lookup-following.js'
import { reportingEthWait } from './eth-wait.js'
import type { CcipRequest } from '../resolution/eth-call.js'
import { ipfsProtocol, ipfsProtocolOf } from '../ipfs/protocol.js'
import { createIpfsGatherer } from '../ipfs/gatherer.js'
import { swarmProtocol, swarmProtocolOf } from '../swarm/protocol.js'
import { ethfsProtocol } from '../ethfs/protocol.js'
import { NO_WEB3_READS, web3Row } from './web3-row.js'
import type { Web3Reads } from './web3-row.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted, DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
import type { CcipDeps } from './egress.js'
import { lazyLightClient } from './lazy-light-client.js'
import { ipfsEndpointRows, swarmEndpointRows } from './endpoint-sources.js'
import { namesRows } from './names-rows.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import type { HostConfig, TunnelRoute } from './protocol.js'
import { LIGHT_CLIENT_NOT_RUNNING, ipfsNodeSource, nodeRouteOf, offResolver, ogProtocol, withGatherSources } from './protocols.js'
import { INTEGRATION_NOT_TUNNELLED, gatherRows } from './integration-source.js'
import type { HostControls, SharedStores } from './protocols.js'
import type { NodeLink, NodeLinks } from './node-link.js'
import { IPFS_NODE_IDENTITY, IPFS_NODE_WORDS } from '../ipfs-node/protocol.js'
import { SWARM_NODE_IDENTITY, SWARM_NODE_WORDS } from '../swarm-node/protocol.js'
import type { HostDeps } from './service.js'
import type { Fetch } from '../gateways/gateways.js'
import { lightClientFetch } from './light-client/lane-fetch.js'
import { lightClientPace, paceOn, routeFor } from './pace.js'
import { TunnelLatch } from './tunnel-latch.js'
import type { RoutePace } from '../route-pace.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'
import { keptIn } from './swarm-chunk-memory.js'

/** What the person is told when a Swarm site is opened with the tunnel on for it, and "Use tunnel to run network nodes" is on. */
export const SWARM_NOT_TUNNELLED = 'Swarm content loads only from the Swarm node Orivon runs on this computer. "Use tunnel to run network nodes" is on in Settings under Tunnels, and the node cannot send its traffic through the tunnel for one site, so this site is not opened while the tunnel is on for it. Turn the tunnel off for it, or turn that setting off, to open it.'

/** Why the IPFS node does not serve a website that has its own tunnel, when "Use tunnel to run network nodes" is on. */
export const IPFS_NOT_TUNNELLED = 'the IPFS node runs outside the tunnel, and "Use tunnel to run network nodes" in Settings under Tunnels is on, so it does not serve a site that has the tunnel on by itself'

export interface TunnelProtocols {
  readonly protocols: readonly Protocol[]
  /** The tunnel route these protocols' requests travel, with what it has measured. */
  readonly route: RoutePace
  /** Whether a request through this tunnel has been answered yet, which a load that waits on a tunnel nobody has used says. */
  readonly latch: TunnelLatch
  /** What answers a page's read of Ethereum for a website of this tunnel: its light client, started at the first read or `.eth` name, whatever the setting for the light client says. */
  readonly eth: EthSource
}

/** The Swarm gatherer of a tunnel-profile website: it claims Swarm content in order to say why it is not loaded, and reads nothing. */
function refusedSwarm (installed: readonly LoadSource[]): Protocol {
  const gatherer: DataGatherer = {
    id: 'swarm',
    supports: (records) => records.some((record) => record.pointer.kind === 'swarm'),
    mount: async () => { throw new ResolutionError('unavailable', SWARM_NOT_TUNNELLED) }
  }
  return swarmProtocolOf(gatherer, installed)
}

/** A CCIP-Read request of a tunnel-profile website: the same fence as any other, sent through `fetch`, with no name resolved here and no pinned dial. */
export function tunnelCcipDeps (fetch: HostDeps['fetch']): CcipDeps {
  return {
    directFetch: async () => { throw new Error('a tunnelled request is never dialled directly') },
    fetch,
    resolveHost: async () => { throw new Error('a name is resolved at the far end of the tunnel, not on this computer') },
    direct: false,
    farEnd: true
  }
}

/** `.eth` and `.og` for a website of this tunnel, proved by the tunnel's own light client, and that client as the source of the website's reads. */
function startNames (config: HostConfig, deps: HostDeps, fetch: HostDeps['fetch'], route: RoutePace, tunnel: TunnelRoute): { readonly ens: Protocol, readonly og: Protocol, readonly eth: EthSource } {
  const resolvers: NameResolver[] = []
  const { lightClient } = config
  if (lightClient === undefined) {
    const why = config.lightClientOff ?? LIGHT_CLIENT_NOT_RUNNING
    resolvers.push(offResolver(why))
    return { ens: defineProtocol(ENS, { resolvers }), og: ogProtocol(deps, { off: why }), eth: offEthSource(config.lightClientOff ?? 'Helios, the Ethereum light client, is not running') }
  }
  const reach = lightClientFetch(lightClient, fetch, deps.localFetch, 'the light client')
  if ('off' in reach) {
    // The refusal depends on the config alone, so the shared client has already reported it to the shell (protocols.ts).
    const why = `the Ethereum servers set in Settings cannot be used: ${reach.off}`
    resolvers.push(offResolver(why))
    return { ens: defineProtocol(ENS, { resolvers }), og: ogProtocol(deps, { off: why }), eth: offEthSource(why) }
  }
  const { provider, servers, status } = lazyLightClient(() => deps.startLightClient(lightClient, reach.send, () => {}, tunnel, { ...lightClientPace(paceOn(route)), startAfterMs: 0 }))
  const ccip = tunnelCcipDeps(fetch)
  const ccipRequest: CcipRequest = async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal)
  // Only the tunnel's own light client, whatever nodes the person ordered: a node that main reaches leaves the browser by its own route, and a tunnelled visit's name sent that way would be tied to this computer's address.
  resolvers.push(reportingEthWait(createEnsResolver({ ethNet: lightClientOnly(provider, ccipRequest) }), deps.post))
  return { ens: defineProtocol(ENS, { resolvers }), og: ogProtocol(deps, { provider, servers }), eth: { provider, status, ccipRequest, by: 'helios', servers } }
}

function startIpfs (config: HostConfig, deps: HostDeps, fetch: HostDeps['fetch'], stores: SharedStores, node: NodeLink | undefined, controls: HostControls, route: RoutePace, readsNodes: boolean): Protocol {
  const dohFetch = allowlisted(config.dnsOverHttps, fetch, 'DNS-over-HTTPS')
  const gatewayFetch = allowlisted([...config.gateways, ...config.ipnsNameServices], fetch, 'the IPFS gatherer')
  const common = { resolveTxt: dohTxtResolver(config.dnsOverHttps, dohFetch, route), ipnsSequences: stores.ipnsSequences, route }
  const viaGateways = {
    fetch: async (url: string, init: Parameters<Fetch>[1]) => await gatewayFetch(url, init),
    gateways: config.gateways,
    ipnsNameServices: config.ipnsNameServices,
    ...common
  }
  // The person reads IPFS from gateways (no node chosen), or there is no node to ask: gateways, through the tunnel.
  // A source an installed integration brought is asked through the tunnel like a gateway, whether or not a node may be.
  const installed = ipfsEndpointRows(config.endpointSources, { transport: tunnelCcipDeps(fetch), allowLoopback: loopbackAllowed(config, deps), route, resolveTxt: common.resolveTxt, ipnsSequences: stores.ipnsSequences })
  if (config.ipfsNode === undefined || node === undefined) return ipfsProtocol(viaGateways, installed)
  const nodeRow = ipfsNodeSource({
    config,
    ipfsNode: config.ipfsNode,
    node,
    // The node is on loopback: the tunnel never carries a read from it.
    nodeFetch: allowlisted([config.ipfsNode.endpoint], deps.fetch, 'the IPFS node'),
    nameServiceFetch: allowlisted(config.ipnsNameServices, fetch, 'the IPFS gatherer'),
    common,
    controls,
    nodeRoute: nodeRouteOf(config, route),
    refusal: () => readsNodes ? undefined : IPFS_NOT_TUNNELLED
  })
  return ipfsProtocolOf({ node: nodeRow, gateways: createIpfsGatherer(viaGateways) }, common.resolveTxt, installed)
}

function startSwarm (config: HostConfig, deps: HostDeps, fetch: HostDeps['fetch'], node: NodeLink | undefined, stores: SharedStores, route: RoutePace, readsNodes: boolean, tunnel: TunnelRoute): Protocol {
  const log = (line: string): void => { console.error(`[verifier] ${line}`) }
  const installed = swarmEndpointRows(config.endpointSources, { transport: tunnelCcipDeps(fetch), allowLoopback: loopbackAllowed(config, deps), route, feedIndexes: stores.swarmFeedIndexes, log })
  if (config.swarmNode !== true || node === undefined || !readsNodes) return refusedSwarm(installed)
  const endpointFetch = allowlisted(config.swarmEndpoints, deps.fetch, 'the Swarm gatherer')
  return swarmProtocol({
    fetch: node.reading(async (url, init) => await endpointFetch(url, init)),
    endpoints: config.swarmEndpoints,
    route: nodeRouteOf(config, route),
    feedIndexes: stores.swarmFeedIndexes,
    log,
    ...(stores.swarmChunks !== undefined && keptIn(stores.swarmChunks, tunnel, deps.chunkChecks)),
    ...(deps.chunkChecks !== undefined && { checker: deps.chunkChecks }),
    beforeMount: node.ensure,
    ...(config.swarmSwitchedOff === true && { holdMounts: true })
  }, installed)
}

/** `shared` is the `.eth` and `.og` protocols and the Ethereum source every other website uses. A website in a tunnel's profile has its name proved by that client when the light client runs outside the tunnel, as every other website's is; its reads are answered by the tunnel's own client whatever the setting says, since a read names addresses the person's own address must not be linked to. `tunnel` is the tunnel these protocols are for. */
export function startTunnelProtocols (config: HostConfig, deps: HostDeps, stores: SharedStores, nodes: NodeLinks, controls: HostControls, shared: { readonly ens: Protocol, readonly og: Protocol, readonly eth: EthSource }, tunnel: TunnelRoute, web3: () => Web3Reads = () => NO_WEB3_READS): TunnelProtocols {
  const latch = new TunnelLatch()
  const fetch = latch.watching(deps.routedFetch(tunnel))
  const route = routeFor(true)
  const ipfsNode = nodes.to(IPFS_NODE_IDENTITY, IPFS_NODE_WORDS)
  const swarmNode = nodes.to(SWARM_NODE_IDENTITY, SWARM_NODE_WORDS)
  const readsNodes = config.tunnelSitesReadNodes?.[tunnel] === true
  const own = startNames(config, deps, fetch, route, tunnel)
  const proving = config.ethereumOutside === true ? shared : own
  // A website in a tunnel's profile reads its records through that tunnel alone.
  const named = withRecordSources(namesRows(), tunnelCcipDeps(fetch), loopbackAllowed(config, deps), stores.recordBytes)
  // A source that runs as a page leaves by the whole browser's route, not by this tunnel: it serves this set's websites only when that is the same route.
  const names = withGatherSources(named, [...gatherRows(config, stores.gather, stores.recordBytes, config.tunnelSitesReadIntegrations?.[tunnel] === true ? undefined : INTEGRATION_NOT_TUNNELLED, tunnel), web3Row(web3)])
  // The file a visit reads names itself to the node that is asked, so only the tunnel's own light client answers, as it does a page's read.
  const ethfs = ethfsProtocol({ ethNet: heliosOnly(own.eth.provider), budgetMs: () => paceOn(route).mountTimeoutMs, log: (line) => { console.error(`[verifier] ${line}`) } })
  return { protocols: [names, proving.ens, proving.og, startIpfs(config, deps, fetch, stores, ipfsNode, controls, route, readsNodes), startSwarm(config, deps, fetch, swarmNode, stores, route, readsNodes, tunnel), ethfs], route, latch, eth: own.eth }
}
