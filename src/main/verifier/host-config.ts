// The configuration the shell hands the verifier host each time it starts:
// what the host may reach, which light client checkpoint it starts from, and
// what the shell remembered for it between runs. Nothing here holds state of
// its own; the subsystem passes in what it owns.

import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { loadOrderOf } from '../integrations/builtins/loading.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import type { AnsweredRoute, EthProviderEntry, HostConfig, NamePaths, NameChainEntry } from '../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../route/route-service.js'
import type { CheckpointRenewal } from './checkpoint-renewal.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import type { EthServersSource } from './eth-servers-source.js'
import { ccipDirectFor, recordHttpDirectFor, tunnelFront, tunnelProfileFronts, unproxiedGatewaysFor } from './host-proxy.js'
import type { InstalledSources } from './installed-sources.js'
import { ipfsNodeEndpoint } from './ipfs-node.js'
import { lightClientConfig } from './light-client-config.js'
import type { ListeningGate } from './listening-gate.js'
import { loopbackPort, routePort } from './loopback-port.js'
import { swarmEndpoints } from './node-endpoints.js'
import { ethereumOutsideTunnel, integrationsMayServeTunnelSites, nodesMayServeTunnelSites, nodesRunThroughTunnel } from './node-route.js'
import { rowSourcesOf } from './scheme-claims.js'
import { swarmSwitchedOff } from './swarm-node-subsystem.js'
import { hostShell } from './shell-serves.js'
import { beaconJson } from './checkpoint-fetch-net.js'
import { gnosisConfig } from './gnosis-config.js'
import type { GnosisConfigDeps } from './gnosis-config.js'
import { ethTestnetsConfig } from './testnet-config.js'
import { asksBeaconServers, ethTestSeam } from './test-seam.js'
import type { EthTestSeam } from './test-seam.js'
import type { VerifierStore } from './verifier-store.js'

/** What `buildHostConfig` reads from the subsystem: its settings, routes and store as getters, so a later change reaches the next host start, and the renewal and listening gate it shares. */
export interface HostConfigInputs {
  readonly loadOrder: () => readonly LoadRow[]
  /** The sources installed integrations brought that load by asking a server, read once for each host built. */
  readonly installedSources: Pick<InstalledSources, 'forHost' | 'gatherForHost' | 'rowsForHost'>
  readonly ipfsLookupServiceChoice: () => boolean
  readonly routesOf: () => RouteService | undefined
  /** The Ethereum nodes that answer a name, in the person's order; undefined until the standards exist, when the light client answers alone. */
  readonly ethProviders: () => readonly EthProviderEntry[] | undefined
  /** The installed name resolvers of every namespace and of `.eth`, in the person's order; none until the standards exist. */
  readonly nameResolvers: () => readonly NameChainEntry[]
  /** The paths of the top-level domains as the name router holds them, read last with the lists above. */
  readonly namePaths: () => NamePaths
  /** Whether the host's requests leave by a front that decides a name on the integration path, read last with the paths. */
  readonly requestsCarried: () => boolean
  /** The tunnels that have carried a response back already, read with it. Left out in a test that has none. */
  readonly tunnelsAnswered?: () => readonly AnsweredRoute[]
  /** The address schemes integrations claim, with the row that answers each, as the address table holds them. */
  readonly protocolSchemes: () => readonly SchemeClaim[]
  readonly renewal: CheckpointRenewal
  /** The Ethereum servers the light client asks, read once for each host built. */
  readonly ethServers: Pick<EthServersSource, 'forHost'>
  readonly store: () => VerifierStore
  readonly listeningGate: ListeningGate
  readonly lightClientSwitchedOff: () => boolean
  /** Whether the person has the Ethereum test networks on (`developer.ethTestnets`), read once for each host built. */
  ethTestnets?: () => boolean
  /** Gnosis Chain's servers and the files of its light client, read once for each host built. */
  readonly gnosis: { readonly servers: Pick<EthServersSource, 'forHost'>, readonly artifact: GnosisConfigDeps['artifact'], readonly files: GnosisConfigDeps['files'] }
  /** Told whether the host starts behind a tunnel's front, as soon as that is known. */
  readonly throughTunnel: (through: boolean) => void
}

/** A row an integration declares for public gateways: its entry id ends with the row's name, after the declaration's. */
const declaredGateways = (row: LoadRow): boolean => row.id.includes('#') && row.id.endsWith('.gateways')

/**
 * The order the host loads by: the person's, except that a test build serves IPFS from its own endpoints, so a row an integration declares for public gateways is On in it,
 * whatever the person's order says: the build's fixture gateways are what it reads. Every other row stays as it is.
 */
export function effectiveLoadOrder (rows: readonly LoadRow[], seam: EthTestSeam | undefined): readonly LoadRow[] {
  if (seam === undefined) return rows
  return rows.map((row): LoadRow => declaredGateways(row) ? { ...row, mode: 'on' } : row)
}

/**
 * The key scope salt for the host's config, or nothing when it cannot be read or made: the host then makes, lists and uses no key, and reads
 * everything else as before. The salt is never in the line.
 */
function keyScopeSaltOf (stored: Pick<VerifierStore, 'keyScopeSalt'>): { readonly keyScopeSalt?: string } {
  try {
    return { keyScopeSalt: stored.keyScopeSalt() }
  } catch (error) {
    console.error('[verifier] the key scope could not be read, so no IPFS key is made or used:', error instanceof Error ? error.message : error)
    return {}
  }
}

type RowFacts = Pick<SchemeRowSource, 'row' | 'record' | 'scheme' | 'reachesNode' | 'endpoint'>

/**
 * Whether the row reads the record type in the scheme the record type is addressed in (the scheme of its own name). A protocol that serves another scheme and lists a row of the
 * record type reads it for its own scheme's addresses, so what it reaches says nothing of the integration that serves the record type's own.
 */
const readsOwnScheme = (source: Pick<SchemeRowSource, 'record' | 'scheme'>): boolean => source.scheme === source.record

/**
 * Whether IPFS may be read from the node Orivon runs: the order holds a row that reads IPFS through a node on this computer, and one of them is not Off. `sources` are
 * the rows the integrations brought that say which of them reach a node; only a row of the integration that serves IPFS's own scheme counts, so no other integration's row
 * turns the node on. An order with no such row reads nothing from the node: the integration that brings the row is not in the registry yet (or was removed), and a person's
 * Off for the row it replaces must not be undone by its absence.
 */
export function ipfsNodeRowUsed (rows: readonly LoadRow[], sources: readonly RowFacts[]): boolean {
  const nodeRows = new Set(sources.filter((source) => source.record === 'ipfs' && readsOwnScheme(source) && source.reachesNode === true).map((source) => source.row))
  return rows.some((row) => nodeRows.has(row.id) && row.mode !== 'off')
}

/**
 * Whether a row that reads IPFS only over the network (public gateways) is On: the person has said yes to reading through them. Counted as `ipfsNodeRowUsed` counts, and a row another
 * integration brought with a server of its own is not one: it reaches that server and no gateway, so it says nothing of reading through public gateways.
 */
export function ipfsGatewaysOn (rows: readonly LoadRow[], sources: readonly RowFacts[]): boolean {
  const networkRows = new Set(sources.filter((source) => source.record === 'ipfs' && readsOwnScheme(source) && source.reachesNode !== true && source.endpoint !== true).map((source) => source.row))
  return rows.some((row) => networkRows.has(row.id) && row.mode === 'on')
}

/**
 * What the node's card of Available networks reads of the load order: the same two answers the host is configured by, over the rows the registry's integrations declare, so the card says
 * what the host does. `node`: a row that reads through the node on this computer is read and not Off. `gateways`: a row that reads over the network only is On.
 * It answers for the IPFS rows only (`ipfsNodeRowUsed` and `ipfsGatewaysOn` read the records of `record === 'ipfs'`), and the only card that reads it is the IPFS node's.
 */
export function nodeCardSourcesOf (registry: Pick<IntegrationsService, 'entries' | 'revocationOf' | 'onChange'>): { readonly node: boolean, readonly gateways: boolean } {
  const order = loadOrderOf(registry.entries())
  const sources = rowSourcesOf(registry)
  return { node: ipfsNodeRowUsed(order, sources), gateways: ipfsGatewaysOn(order, sources) }
}

export async function buildHostConfig (inputs: HostConfigInputs): Promise<HostConfig> {
  const { renewal, listeningGate, routesOf } = inputs
  // Started before anything is awaited, so the requests waiting for the host count their time to start from its end.
  const renewing = renewal.start()
  if (renewing !== undefined) listeningGate.hold(renewing)
  const seam = ethTestSeam()
  const front = await tunnelFront(routesOf())
  inputs.throughTunnel(front !== undefined)
  const stored = inputs.store()
  const swarmChunks = stored.swarmChunks()
  const lightClient = await lightClientConfig({ switchedOff: inputs.lightClientSwitchedOff(), renewing, renewal, servers: inputs.ethServers.forHost() })
  const gateways = DEFAULT_ENDPOINTS.gateways
  const loadOrder = effectiveLoadOrder(inputs.loadOrder(), seam)
  const unproxiedGateways = front === undefined ? await unproxiedGatewaysFor(gateways, seam !== undefined) : []
  const ccipDirect = front === undefined && await ccipDirectFor(seam !== undefined)
  const recordHttpDirect = front === undefined && await recordHttpDirectFor(seam !== undefined)
  const profileFronts = await tunnelProfileFronts(routesOf())
  const ethereumOutside = await ethereumOutsideTunnel(front !== undefined)
  const ethTestnets = inputs.ethTestnets?.() === true ? await ethTestnetsConfig({ switchedOff: inputs.lightClientSwitchedOff(), seam, nowSeconds: Math.floor(Date.now() / 1000), ...(asksBeaconServers(seam) && { get: async (url: string) => await beaconJson(url) }) }) : undefined
  const gnosis = await gnosisConfig({ switchedOff: inputs.lightClientSwitchedOff(), servers: inputs.gnosis.servers.forHost(), artifact: inputs.gnosis.artifact, files: inputs.gnosis.files })
  const endpointSources = inputs.installedSources.forHost()
  const gatherSources = inputs.installedSources.gatherForHost()
  const protocolRows = inputs.installedSources.rowsForHost()
  // Read last, with nothing awaited after them: the host is told of a change from the moment it is forked, and a list read before an await could miss one that arrives before 'start'.
  const ethProviders = inputs.ethProviders()
  const nameResolvers = inputs.nameResolvers()
  const namePaths = inputs.namePaths()
  const requestsCarried = inputs.requestsCarried()
  const answered = inputs.tunnelsAnswered?.() ?? []
  const protocolSchemes = inputs.protocolSchemes()
  return {
    port: loopbackPort(),
    routePorts: { nym: routePort('nym'), socks5: routePort('socks5'), integration: routePort('integration') },
    nameResolvers,
    namePaths,
    ...(requestsCarried && { requestsCarried: true }),
    ...(answered.length > 0 && { tunnelsAnswered: answered }),
    protocolSchemes,
    ...(protocolRows.length > 0 && { protocolRows }),
    protocolPartitionSalt: stored.partitionSalt(),
    ...lightClient,
    loadOrder,
    ...(endpointSources.length > 0 && { endpointSources }),
    ...(gatherSources.length > 0 && { gather: { sources: gatherSources, partitionSalt: stored.partitionSalt() } }),
    gateways,
    // Through the tunnel nothing is reached around it, whatever the proxy check answers.
    unproxiedGateways,
    ccipDirect,
    ...(recordHttpDirect && { recordHttpDirect: true }),
    ...(front === undefined ? {} : { front }),
    profileFronts,
    ipnsNameServices: seam === undefined ? DEFAULT_ENDPOINTS.ipnsNameServices : [],
    dnsOverHttps: seam?.dnsOverHttps ?? DEFAULT_ENDPOINTS.dnsOverHttps,
    ipnsSequences: stored.ipnsSequences(),
    swarmEndpoints: swarmEndpoints(seam),
    ...(seam === undefined && { swarmNode: true }),
    ...(swarmSwitchedOff() && { swarmSwitchedOff: true }),
    tunnelSitesReadNodes: { nym: nodesMayServeTunnelSites('nym'), socks5: nodesMayServeTunnelSites('socks5'), integration: nodesMayServeTunnelSites('integration') },
    tunnelSitesReadIntegrations: { nym: integrationsMayServeTunnelSites('nym'), socks5: integrationsMayServeTunnelSites('socks5'), integration: integrationsMayServeTunnelSites('integration') }, ...(nodesRunThroughTunnel() && { nodesRouted: true }), ...(ethereumOutside && { ethereumOutside: true }),
    ...(ipfsNodeRowUsed(loadOrder, protocolRows) && (seam === undefined || seam.ipfsNode !== undefined) && { ipfsNode: { endpoint: ipfsNodeEndpoint(), partitionSalt: stored.partitionSalt(), ...keyScopeSaltOf(stored), lookupService: inputs.ipfsLookupServiceChoice(), ...(seam?.ipfsNode?.retryWaitMs !== undefined && { retryWaitMs: seam.ipfsNode.retryWaitMs }) } }),
    swarmFeedIndexes: stored.swarmFeedIndexes(),
    nameSchemes: stored.allNameSchemes(),
    ...(swarmChunks !== undefined && { swarmChunks }),
    ...(seam === undefined ? {} : { fixtures: seam.fixtures }),
    shell: hostShell(),
    ...(seam?.recordUrlsOnLoopback === true && { recordUrlsOnLoopback: true as const }),
    ...(seam?.ethRpc !== undefined && { fixtureEthRpc: seam.ethRpc }),
    ...(seam?.gnosisClockMs !== undefined && { fixtureGnosisClockMs: seam.gnosisClockMs }),
    ...(ethTestnets !== undefined && { ethTestnets }),
    gnosis,
    ...(ethProviders !== undefined && { ethProviders })
  }
}
