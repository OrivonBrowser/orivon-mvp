// The configuration the shell hands the verifier host each time it starts:
// what the host may reach, which light client checkpoint it starts from, and
// what the shell remembered for it between runs. Nothing here holds state of
// its own; the subsystem passes in what it owns.

import { withIpfsSource } from '../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { EthProviderEntry, HostConfig } from '../../protocols/verifier-host/protocol.js'
import type { RouteService } from '../route/route-service.js'
import type { CheckpointRenewal } from './checkpoint-renewal.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import { ccipDirectFor, recordHttpDirectFor, tunnelFront, tunnelProfileFronts, unproxiedGatewaysFor } from './host-proxy.js'
import { ipfsNodeEndpoint } from './ipfs-node-subsystem.js'
import type { ListeningGate } from './listening-gate.js'
import { loopbackPort } from './loopback-port.js'
import { ethereumOutsideTunnel, nodesMayServeTunnelSites, nodesRunThroughTunnel } from './node-route.js'
import { checkpointProblem } from './status-view.js'
import { swarmNodeEndpoint } from './swarm-node-subsystem.js'
import { ethTestSeam } from './test-seam.js'
import type { EthTestSeam } from './test-seam.js'
import type { VerifierStore } from './verifier-store.js'

/** What `buildHostConfig` reads from the subsystem: its settings, routes and store as getters, so a later change reaches the next host start, and the renewal and listening gate it shares. */
export interface HostConfigInputs {
  readonly loadOrder: () => readonly LoadRow[]
  readonly ipfsLookupServiceChoice: () => boolean
  readonly routesOf: () => RouteService | undefined
  /** The Ethereum nodes that answer a name, in the person's order; undefined until the standards exist, when the light client answers alone. */
  readonly ethProviders: () => readonly EthProviderEntry[] | undefined
  readonly renewal: CheckpointRenewal
  readonly store: () => VerifierStore
  readonly listeningGate: ListeningGate
  readonly lightClientSwitchedOff: () => boolean
  /** Told whether the host starts behind a tunnel's front, as soon as that is known. */
  readonly throughTunnel: (through: boolean) => void
}

/** The Bee-API origins Swarm reads from: the node Orivon runs, unless a test build names its own. */
export function swarmEndpoints (seam: EthTestSeam | undefined): readonly string[] {
  return seam === undefined ? [swarmNodeEndpoint()] : seam.swarmEndpoints ?? []
}

/**
 * The order the host loads by: the person's, except that a test build serves IPFS from its own endpoints, or from a fixture
 * standing in for the node when it names one, whatever the person's order says.
 */
export function effectiveLoadOrder (rows: readonly LoadRow[], seam: EthTestSeam | undefined): readonly LoadRow[] {
  return seam === undefined ? rows : withIpfsSource(rows, seam.ipfsNode !== undefined ? 'node' : 'gateways')
}

/** Whether IPFS may be read from the node Orivon runs: its row is not Off in `rows` (as `effectiveLoadOrder` gave them). */
export function ipfsNodeRowUsed (rows: readonly LoadRow[]): boolean {
  return rows.find((row) => row.id === 'ipfs-node')?.mode !== 'off'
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
  let lightClient: Pick<HostConfig, 'lightClient' | 'lightClientOff'>
  if (inputs.lightClientSwitchedOff()) {
    lightClient = { lightClient: undefined, lightClientOff: 'the Ethereum light client is switched off, so no .eth name can be verified' }
  } else {
    await renewing
    const choice = renewal.chooseForStart()
    lightClient = choice.ok
      ? { lightClient: { executionRpcs: DEFAULT_ENDPOINTS.executionRpcs, consensusRpc: DEFAULT_ENDPOINTS.consensusRpc, checkpoint: choice.checkpoint.root } }
      : { lightClient: undefined, lightClientOff: `the Ethereum light client cannot start: ${checkpointProblem(choice, renewal.problem())}` }
  }
  const gateways = seam?.gateways ?? DEFAULT_ENDPOINTS.gateways
  const loadOrder = effectiveLoadOrder(inputs.loadOrder(), seam)
  const unproxiedGateways = front === undefined ? await unproxiedGatewaysFor(gateways, seam !== undefined) : []
  const ccipDirect = front === undefined && await ccipDirectFor(seam !== undefined)
  const recordHttpDirect = front === undefined && await recordHttpDirectFor(seam !== undefined)
  const profileFronts = await tunnelProfileFronts(routesOf())
  const ethereumOutside = await ethereumOutsideTunnel(front !== undefined)
  // Read last, with nothing awaited after it: the host is told of a change from the moment it is forked, and a list read before an await could miss one that arrives before 'start'.
  const ethProviders = inputs.ethProviders()
  return {
    port: loopbackPort(),
    ...lightClient,
    loadOrder,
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
    tunnelSitesReadNodes: { nym: nodesMayServeTunnelSites('nym'), socks5: nodesMayServeTunnelSites('socks5') }, ...(nodesRunThroughTunnel() && { nodesRouted: true }), ...(ethereumOutside && { ethereumOutside: true }),
    ...(ipfsNodeRowUsed(loadOrder) && { ipfsNode: { endpoint: ipfsNodeEndpoint(), partitionSalt: stored.partitionSalt(), lookupService: inputs.ipfsLookupServiceChoice(), ...(seam?.ipfsNode?.retryWaitMs !== undefined && { retryWaitMs: seam.ipfsNode.retryWaitMs }) } }),
    swarmFeedIndexes: stored.swarmFeedIndexes(),
    ...(seam === undefined ? {} : { fixtures: seam.fixtures }),
    ...(seam?.recordUrlsOnLoopback === true && { recordUrlsOnLoopback: true as const }),
    ...(seam?.ethRpc !== undefined && { fixtureEthRpc: seam.ethRpc }),
    ...(ethProviders !== undefined && { ethProviders })
  }
}
