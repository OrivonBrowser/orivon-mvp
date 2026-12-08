// The protocols a website in a tunnel's profile is served from, one set for each tunnel. They share no network path with the
// ones every other website uses (`protocols.ts`), nor with the other tunnel's: each fetch they make is the routed fetch of
// their tunnel (`routed-fetch.ts`). A row a
// protocol integration serves answers such a website only while that integration's declaration does not reach a node, or while
// `tunnelSitesReadNodes` says, for this tunnel, that the nodes run through it (`tunnelReadRefusal`, `tunnel-reads.ts`).
// A tunnel that is down fails every fetch; nothing here has another way out to fall back to.

import type { Protocol } from '../protocol.js'
import { NO_SCHEME_READS, schemeRow } from './scheme-row.js'
import type { SchemeReads } from './scheme-row.js'
import { acceptedRowSources } from './scheme-row-source.js'
import type { CcipDeps } from './egress.js'
import { namesRows } from './names-rows.js'
import { loopbackAllowed, withRecordSources } from './record-source.js'
import type { HostConfig, TunnelRoute } from './protocol.js'
import { dnsRecordsReader, dnsValueReader, withGatherSources } from './protocols.js'
import type { DnsRecordsOf } from './serve/scheme-mount.js'
import { INTEGRATION_NOT_TUNNELLED, gatherRows } from './integration-source.js'
import type { HostControls, SharedStores } from './protocols.js'
import type { NodeLinks } from './node-link.js'
import type { HostDeps } from './service.js'
import { routeFor } from './pace.js'
import { TunnelLatch } from './tunnel-latch.js'
import type { RoutePace } from '../route-pace.js'

/** Why the IPFS node does not serve a website that has its own tunnel, when "Use tunnel to run network nodes" is on. */
export const IPFS_NOT_TUNNELLED = 'the IPFS node runs outside the tunnel, and "Use tunnel to run network nodes" in Settings under Tunnels is on, so it does not serve a site that has the tunnel on by itself'

export interface TunnelProtocols {
  readonly protocols: readonly Protocol[]
  /** The tunnel route these protocols' requests travel, with what it has measured. */
  readonly route: RoutePace
  /** Whether a request through this tunnel has been answered yet, which a load that waits on a tunnel nobody has used says. */
  readonly latch: TunnelLatch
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

/** The protocols of the websites of the profile of `tunnel`, which the person's names are loaded through as every other website's are. */
export function startTunnelProtocols (config: HostConfig, deps: HostDeps, stores: SharedStores, _nodes: NodeLinks, _controls: HostControls, tunnel: TunnelRoute, reads: () => SchemeReads = () => NO_SCHEME_READS): TunnelProtocols {
  const latch = new TunnelLatch()
  const fetch = latch.watching(deps.routedFetch(tunnel))
  const route = routeFor(true)
  // A website in a tunnel's profile reads its records through that tunnel alone.
  const named = withRecordSources(namesRows(), tunnelCcipDeps(fetch), loopbackAllowed(config, deps), stores.recordBytes)
  // A source that runs as a page leaves by the whole browser's route, not by this tunnel: it serves this set's websites only when that is the same route.
  const names = withGatherSources(named, [...gatherRows(config, stores.gather, stores.recordBytes, config.tunnelSitesReadIntegrations?.[tunnel] === true ? undefined : INTEGRATION_NOT_TUNNELLED, tunnel, route), ...acceptedRowSources(config.protocolRows).map((source) => schemeRow(source, reads, dnsValueReader(config, fetch, route)))])
  return { protocols: [names], route, latch, dnsRecords: dnsRecordsReader(config, fetch, route) }
}
