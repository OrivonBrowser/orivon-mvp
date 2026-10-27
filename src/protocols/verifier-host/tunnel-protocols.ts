// The protocols a website in a tunnel's profile is served from, one set for each tunnel. They share no network path with the
// ones every other website uses (`protocols.ts`), nor with the other tunnel's: each fetch they make is the routed fetch of
// their tunnel (`routed-fetch.ts`), and the name is proved by a light client of their own whose requests ride it too. A local node is asked only when `tunnelSitesReadNodes` says, for this tunnel, its
// traffic does not betray the site; otherwise the site's IPFS is read from gateways, through the tunnel, only after the
// person's yes. A tunnel that is down fails every fetch; nothing here has another way out to fall back to.

import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { ResolutionError } from '../resolution/records.js'
import type { DataGatherer } from '../resolution/providers.js'
import { ENS } from '../ens/descriptor.js'
import { createEnsResolver } from '../ens/resolver.js'
import { heliosOnly } from '../ens/eth-net-selection.js'
import { reportingEthWait } from './eth-wait.js'
import type { CcipRequest, Eip1193Provider } from '../ens/resolver.js'
import { ipfsProtocol, ipfsProtocolOf } from '../ipfs/protocol.js'
import { createIpfsGatherer } from '../ipfs/gatherer.js'
import { swarmProtocol, swarmProtocolOf } from '../swarm/protocol.js'
import { dohTxtResolver } from './doh.js'
import { allowlisted, DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
import type { CcipDeps } from './egress.js'
import { createFixtureResolver } from './fixture-resolver.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import type { HostConfig, TunnelRoute } from './protocol.js'
import { ipfsNodeSource, nodeRouteOf, offResolver } from './protocols.js'
import type { HostControls, SharedStores } from './protocols.js'
import type { NodeLink, NodeLinks } from './node-link.js'
import { IPFS_NODE_IDENTITY, IPFS_NODE_WORDS } from '../ipfs-node/protocol.js'
import { SWARM_NODE_IDENTITY, SWARM_NODE_WORDS } from '../swarm-node/protocol.js'
import type { HostDeps, LightClient } from './service.js'
import type { Fetch } from '../gateways/gateways.js'
import { paceOn, routeFor } from './pace.js'
import type { RoutePace } from '../route-pace.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'

/** What the person is told when a Swarm site is opened with the tunnel on for it, and "Use tunnel to run network nodes" is on. */
export const SWARM_NOT_TUNNELLED = 'Swarm content loads only from the Swarm node Orivon runs on this computer. "Use tunnel to run network nodes" is on in Settings under Tunnels, and the node cannot send its traffic through the tunnel for one site, so this site is not opened while the tunnel is on for it. Turn the tunnel off for it, or turn that setting off, to open it.'

/** Why the IPFS node does not serve a website that has its own tunnel, when "Use tunnel to run network nodes" is on. */
export const IPFS_NOT_TUNNELLED = 'the IPFS node runs outside the tunnel, and "Use tunnel to run network nodes" in Settings under Tunnels is on, so it does not serve a site that has the tunnel on by itself'

export interface TunnelProtocols {
  readonly protocols: readonly Protocol[]
  /** The tunnel route these protocols' requests travel, with what it has measured. */
  readonly route: RoutePace
  /** What answers a page's read of Ethereum for a website of this tunnel: its light client, started at the first read or `.eth` name, or the shared one when the light client runs outside the tunnel. */
  readonly eth: EthSource
}

/** The Swarm gatherer of a tunnel-profile website: it claims Swarm content in order to say why it is not loaded, and reads nothing. */
function refusedSwarm (): Protocol {
  const gatherer: DataGatherer = {
    id: 'swarm',
    supports: (records) => records.some((record) => record.pointer.kind === 'swarm'),
    mount: async () => { throw new ResolutionError('unavailable', SWARM_NOT_TUNNELLED) }
  }
  return swarmProtocolOf(gatherer)
}

/** A light client that starts at its first request, so a host that serves no tunnel-profile `.eth` name or read never syncs a second one. */
function lazyLightClient (start: () => LightClient): { readonly provider: Eip1193Provider, readonly status: LightClient['status'] } {
  let client: LightClient | undefined
  return { provider: { request: async (args) => await (client ??= start()).provider.request(args) }, status: () => client?.status() ?? { state: 'starting' } }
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

function startEns (config: HostConfig, deps: HostDeps, fetch: HostDeps['fetch'], route: RoutePace, tunnel: TunnelRoute): { readonly protocol: Protocol, readonly eth: EthSource } {
  const resolvers = []
  if (config.fixtures !== undefined && deps.fixturesAllowed) resolvers.push(createFixtureResolver(config.fixtures, deps.post))
  const { lightClient } = config
  if (lightClient === undefined) {
    resolvers.push(offResolver(config.lightClientOff ?? 'the Ethereum light client is not running, so no .eth name can be verified'))
    return { protocol: defineProtocol(ENS, { resolvers }), eth: offEthSource(config.lightClientOff ?? 'the Ethereum light client is not running') }
  }
  const { provider, status } = lazyLightClient(() => deps.startLightClient(lightClient, allowlisted([...lightClient.executionRpcs, lightClient.consensusRpc], fetch, 'the light client'), () => {}, tunnel, { syncWaitMs: paceOn(route).syncWaitMs, startAfterMs: 0 }))
  const ccip = tunnelCcipDeps(fetch)
  const ccipRequest: CcipRequest = async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal)
  resolvers.push(reportingEthWait(createEnsResolver({ ethNet: heliosOnly(provider), ccipRequest }), deps.post))
  return { protocol: defineProtocol(ENS, { resolvers }), eth: { provider, status, ccipRequest, by: 'helios' } }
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
  if (config.ipfsNode === undefined || node === undefined) return ipfsProtocol(viaGateways)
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
  return ipfsProtocolOf({ node: nodeRow, gateways: createIpfsGatherer(viaGateways) }, common.resolveTxt)
}

function startSwarm (config: HostConfig, deps: HostDeps, node: NodeLink | undefined, stores: SharedStores, route: RoutePace, readsNodes: boolean): Protocol {
  if (config.swarmNode !== true || node === undefined || !readsNodes) return refusedSwarm()
  const endpointFetch = allowlisted(config.swarmEndpoints, deps.fetch, 'the Swarm gatherer')
  return swarmProtocol({
    fetch: node.reading(async (url, init) => await endpointFetch(url, init)),
    endpoints: config.swarmEndpoints,
    route: nodeRouteOf(config, route),
    feedIndexes: stores.swarmFeedIndexes,
    beforeMount: node.ensure
  })
}

/** `shared` is the `.eth` protocol and the Ethereum source every other website uses, which a website in a tunnel's profile uses when the light client runs outside the tunnel: its name is then proved, and its reads answered, by the same client every other website's are. `tunnel` is the tunnel these protocols are for. */
export function startTunnelProtocols (config: HostConfig, deps: HostDeps, stores: SharedStores, nodes: NodeLinks, controls: HostControls, shared: { readonly protocol: Protocol, readonly eth: EthSource }, tunnel: TunnelRoute): TunnelProtocols {
  const fetch = deps.routedFetch(tunnel)
  const route = routeFor(true)
  const ipfsNode = nodes.to(IPFS_NODE_IDENTITY, IPFS_NODE_WORDS)
  const swarmNode = nodes.to(SWARM_NODE_IDENTITY, SWARM_NODE_WORDS)
  const readsNodes = config.tunnelSitesReadNodes?.[tunnel] === true
  const ens = config.ethereumOutside === true ? shared : startEns(config, deps, fetch, route, tunnel)
  // The shared client proves the website's reads, but the offchain lookups a page's call reverts with are the page's own requests, so they leave through this tunnel and not from the address the tunnel hides.
  const eth: EthSource = config.ethereumOutside === true ? { ...shared.eth, ccipRequest: async (parameters, signal) => await guardedCcipRequest(parameters, tunnelCcipDeps(fetch), DEFAULT_CCIP_LIMITS, signal) } : ens.eth
  // A website in a tunnel's profile reads its records through that tunnel alone.
  const names = withRecordSources(ens.protocol, tunnelCcipDeps(fetch), loopbackAllowed(config, deps), stores.recordBytes)
  return { protocols: [names, startIpfs(config, deps, fetch, stores, ipfsNode, controls, route, readsNodes), startSwarm(config, deps, swarmNode, stores, route, readsNodes)], route, eth }
}
