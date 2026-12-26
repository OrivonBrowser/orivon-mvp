// The configuration the shell hands the verifier host each time it starts:
// what the host may reach, and
// what the shell remembered for it between runs. Nothing here holds state of
// its own; the subsystem passes in what it owns.

import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { AnsweredRoute, HostConfig, NamePaths, NameChainEntry } from '../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../route/route-service.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { ccipDirectFor, proxyAsksNow, recordHttpDirectFor, tunnelFront, tunnelProfileFronts } from './host-proxy.js'
import type { InstalledSources } from './installed-sources.js'
import { localNodeStandsIn } from './local-nodes.js'
import { LISTENER_KEY, loopbackPort, routePort } from './loopback-port.js'
import { knownTunnels } from '../route/tunnel-keys.js'
import type { TunnelKind } from '../route/route-state.js'
import { integrationsMayServeTunnelSites, logRoutes, nodesMayServeTunnelSites, nodesRunThroughTunnel } from './node-route.js'
import { hostShell } from './shell-serves.js'
import { ethTestSeam, loadOrderOverrideLine, tellOverrideOnce } from './test-seam.js'
import type { EthTestSeam } from './test-seam.js'
import type { VerifierStore } from './verifier-store.js'

/** What `buildHostConfig` reads from the subsystem: its settings, routes and store as getters, so a later change reaches the next host start. */
export interface HostConfigInputs {
  readonly loadOrder: () => readonly LoadRow[]
  /** The sources installed integrations brought that load by asking a server, read once for each host built. */
  readonly installedSources: Pick<InstalledSources, 'forHost' | 'gatherForHost' | 'rowsForHost'>
  readonly routesOf: () => RouteService | undefined
  /** The installed name resolvers of every namespace and of `.eth`, in the person's order; none until the standards exist. */
  readonly nameResolvers: () => readonly NameChainEntry[]
  /** The paths of the top-level domains as the name router holds them, read last with the lists above. */
  readonly namePaths: () => NamePaths
  /** Whether the host's requests leave by a front that decides a name on the integration path, read last with the paths. */
  readonly requestsCarried: () => boolean
  /** The tunnels that have carried a response back already, read with it. Left out in a test that has none. */
  readonly tunnelsAnswered?: () => readonly AnsweredRoute[]
  /** The names of the tunnels (`tunnel-names.ts`), read with them. Left out in a test that has none. */
  readonly tunnelNames?: () => Readonly<Record<TunnelKind, string>>
  /** The address schemes integrations claim, with the row that answers each, as the address table holds them. */
  readonly protocolSchemes: () => readonly SchemeClaim[]
  readonly store: () => VerifierStore
  /** Told whether the host starts behind a tunnel's front, as soon as that is known. */
  readonly throughTunnel: (through: boolean) => void
}

/** A row an integration declares for public gateways: its entry id ends with the row's name, after the declaration's. */
const declaredGateways = (row: LoadRow): boolean => row.id.includes('#') && row.id.endsWith('.gateways')

/**
 * The order the host loads by: the person's, except that a test build with no stand-in for a local node serves from the endpoints its fixtures give, so a row an integration declares for public gateways is On in it,
 * whatever the person's order says: the build's fixture gateways are what it reads. A build in which a local node has a stand-in (`localNodeStandsIn`) reads from that node as the person's order
 * says, the gateways' row in the mode the order gives it (Ask in a fresh profile), so a second source, an offer or an Off row follows the rows as it does for a person. Every other row stays as it is.
 */
export function effectiveLoadOrder (rows: readonly LoadRow[], seam: EthTestSeam | undefined, tell: (line: string) => void = tellOverrideOnce): readonly LoadRow[] {
  if (seam === undefined || localNodeStandsIn()) return rows
  // A test build says so in the app log when it reads a row the person's order does not have On as On, so a log shows why a read went through public gateways.
  const overridden = rows.filter((row) => declaredGateways(row) && row.mode !== 'on')
  if (overridden.length > 0) tell(loadOrderOverrideLine(overridden.map((row) => row.id)))
  return rows.map((row): LoadRow => declaredGateways(row) ? { ...row, mode: 'on' } : row)
}

/** `of`, for every tunnel there is or has been. */
const forEachTunnel = <T>(of: (tunnel: TunnelKind) => T): Record<TunnelKind, T> => Object.fromEntries(knownTunnels().map((tunnel) => [tunnel, of(tunnel)]))

export async function buildHostConfig (inputs: HostConfigInputs): Promise<HostConfig> {
  const { routesOf } = inputs
  const seam = ethTestSeam()
  const front = await tunnelFront(routesOf())
  inputs.throughTunnel(front !== undefined)
  const stored = inputs.store()
  const ccipDirect = front === undefined && await ccipDirectFor(seam !== undefined)
  const recordHttpDirect = front === undefined && await recordHttpDirectFor(seam !== undefined)
  const profileFronts = await tunnelProfileFronts(routesOf())
  logRoutes(front !== undefined)
  const endpointSources = inputs.installedSources.forHost()
  const gatherSources = inputs.installedSources.gatherForHost()
  const protocolRows = inputs.installedSources.rowsForHost()
  // Read last, with nothing awaited after them: the host is told of a change from the moment it is forked, and a list read before an await could miss one that arrives before 'start'.
  const loadOrder = effectiveLoadOrder(inputs.loadOrder(), seam)
  const nameResolvers = inputs.nameResolvers()
  const namePaths = inputs.namePaths()
  const requestsCarried = inputs.requestsCarried()
  const answered = inputs.tunnelsAnswered?.() ?? []
  const protocolSchemes = inputs.protocolSchemes()
  return {
    port: loopbackPort(),
    routePorts: forEachTunnel(routePort),
    listenerKey: LISTENER_KEY,
    ...(inputs.tunnelNames && { tunnelNames: inputs.tunnelNames() }),
    nameResolvers,
    namePaths,
    ...(requestsCarried && { requestsCarried: true }),
    ...(answered.length > 0 && { tunnelsAnswered: answered }),
    protocolSchemes,
    ...(protocolRows.length > 0 && { protocolRows }),
    protocolPartitionSalt: stored.partitionSalt(),
    loadOrder,
    ...(endpointSources.length > 0 && { endpointSources }),
    ...(gatherSources.length > 0 && { gather: { sources: gatherSources, partitionSalt: stored.partitionSalt() } }),
    // Through the tunnel nothing is reached around it, whatever the proxy check answers.
    ccipDirect,
    ...(recordHttpDirect && { recordHttpDirect: true }),
    ...(front === undefined ? {} : { front }),
    profileFronts,
    dnsOverHttps: seam?.dnsOverHttps ?? DEFAULT_ENDPOINTS.dnsOverHttps,
    tunnelSitesReadNodes: forEachTunnel(nodesMayServeTunnelSites),
    tunnelSitesReadIntegrations: forEachTunnel(integrationsMayServeTunnelSites),
    ...(nodesRunThroughTunnel() && { nodesRouted: true }),
    nameSchemes: stored.allNameSchemes(),
    provedNames: stored.allProvedNames(),
    ...(seam === undefined ? {} : { fixtures: seam.fixtures, ...(seam.notSyncedMs !== undefined && { fixturesNotSyncedMs: seam.notSyncedMs }) }),
    shell: hostShell(), ...proxyAsksNow(),
    ...(seam?.recordUrlsOnLoopback === true && { recordUrlsOnLoopback: true as const })
  }
}
