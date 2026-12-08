// The protocols a website in a tunnel's profile is served from, one set for each tunnel. They share no network path with the
// ones every other website uses (`protocols.ts`), nor with the other tunnel's: each fetch they make is the routed fetch of
// their tunnel (`routed-fetch.ts`), and the name is proved by a light client of their own whose requests ride it too. A row a
// protocol integration serves answers such a website only while that integration's declaration does not reach a node, or while
// `tunnelSitesReadNodes` says, for this tunnel, that the nodes run through it (`tunnelReadRefusal`, `tunnel-reads.ts`).
// A tunnel that is down fails every fetch; nothing here has another way out to fall back to.

import type { Protocol } from '../protocol.js'
import type { CcipRequest } from '../resolution/eth-call.js'
import { NO_SCHEME_READS, schemeRow } from './scheme-row.js'
import type { SchemeReads } from './scheme-row.js'
import { acceptedRowSources } from './scheme-row-source.js'
import { DEFAULT_CCIP_LIMITS, guardedCcipRequest } from './egress.js'
import type { CcipDeps } from './egress.js'
import { lazyLightClient } from './lazy-light-client.js'
import { namesRows } from './names-rows.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import type { HostConfig, TunnelRoute } from './protocol.js'
import { dnsRecordsReader, dnsValueReader, withGatherSources } from './protocols.js'
import type { DnsRecordsOf } from './serve/scheme-dns-name.js'
import { INTEGRATION_NOT_TUNNELLED, gatherRows } from './integration-source.js'
import type { HostControls, SharedStores } from './protocols.js'
import type { NodeLinks } from './node-link.js'
import type { HostDeps } from './service.js'
import { lightClientFetch } from './light-client/lane-fetch.js'
import { lightClientPace, paceOn, routeFor } from './pace.js'
import { TunnelLatch } from './tunnel-latch.js'
import type { RoutePace } from '../route-pace.js'
import { offEthSource } from './eth-rpc.js'
import type { EthSource } from './eth-rpc.js'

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
  /** What a typed DNS name publishes, read through this tunnel. */
  readonly dnsRecords: DnsRecordsOf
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

/** The tunnel's own light client as the source of a website's reads of Ethereum, or the reason there is none. */
function startNames (config: HostConfig, deps: HostDeps, fetch: HostDeps['fetch'], route: RoutePace, tunnel: TunnelRoute): { readonly eth: EthSource } {
  const { lightClient } = config
  if (lightClient === undefined) return { eth: offEthSource(config.lightClientOff ?? 'Helios, the Ethereum light client, is not running') }
  const reach = lightClientFetch(lightClient, fetch, deps.localFetch, 'the light client')
  // The refusal depends on the config alone, so the shared client has already reported it to the shell (protocols.ts).
  if ('off' in reach) return { eth: offEthSource(`the Ethereum servers set in Settings cannot be used: ${reach.off}`) }
  const { provider, servers, status } = lazyLightClient(() => deps.startLightClient(lightClient, reach.send, () => {}, tunnel, { ...lightClientPace(paceOn(route)), startAfterMs: 0 }))
  const ccip = tunnelCcipDeps(fetch)
  const ccipRequest: CcipRequest = async (parameters, signal) => await guardedCcipRequest(parameters, ccip, DEFAULT_CCIP_LIMITS, signal)
  return { eth: { provider, status, ccipRequest, by: 'helios', servers } }
}

/** The protocols of the websites of the profile of `tunnel`, which the person's names are loaded through as every other website's are: their reads of Ethereum are answered by the tunnel's own light client whatever the setting says, since a read names addresses the person's own address must not be linked to. */
export function startTunnelProtocols (config: HostConfig, deps: HostDeps, stores: SharedStores, _nodes: NodeLinks, _controls: HostControls, tunnel: TunnelRoute, reads: () => SchemeReads = () => NO_SCHEME_READS): TunnelProtocols {
  const latch = new TunnelLatch()
  const fetch = latch.watching(deps.routedFetch(tunnel))
  const route = routeFor(true)
  const own = startNames(config, deps, fetch, route, tunnel)
  // A website in a tunnel's profile reads its records through that tunnel alone.
  const named = withRecordSources(namesRows(), tunnelCcipDeps(fetch), loopbackAllowed(config, deps), stores.recordBytes)
  // A source that runs as a page leaves by the whole browser's route, not by this tunnel: it serves this set's websites only when that is the same route.
  const names = withGatherSources(named, [...gatherRows(config, stores.gather, stores.recordBytes, config.tunnelSitesReadIntegrations?.[tunnel] === true ? undefined : INTEGRATION_NOT_TUNNELLED, tunnel, route), ...acceptedRowSources(config.protocolRows).map((source) => schemeRow(source, reads, dnsValueReader(config, fetch, route)))])
  return { protocols: [names], route, latch, eth: own.eth, dnsRecords: dnsRecordsReader(config, fetch, route) }
}
