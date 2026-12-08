// What the Settings section and the site-info popover say about the light client: the facts the subsystem holds, handed in as
// getters, are read each time a view is drawn and put into words by `status-view.ts`. Tied to Electron only through the
// node subsystems it reads the state of.

import type { LoadRow } from '../../protocols/resolution/load-order.js'
import type { LightClientState } from '../../protocols/verifier-host/protocol.js'
import type { CheckpointRenewal } from './checkpoint-renewal.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
import type { EthServersSource } from './eth-servers-source.js'
import { gnosisClientView } from './gnosis-view.js'
import { ipfsNodeRowUsed } from './host-config.js'
import type { SchemeRowSource } from '../../protocols/verifier-host/scheme-row-source.js'
import { ipfsNodeEndpoint, ipfsNodeState } from './ipfs-node.js'
import { swarmEndpoints } from './node-endpoints.js'
import { lightClientView } from './status-view.js'
import type { LightClientView } from './status-view.js'
import { swarmNodeState } from './swarm-node-subsystem.js'
import { ethTestSeam } from './test-seam.js'

/** What a view reads from the subsystem, each as a getter so that a later change reaches the next view. */
export interface VerifierViewInputs {
  readonly lightClient: () => LightClientState
  /** Gnosis Chain's light client, once something has read the chain since the host started; absent before. */
  readonly gnosis: () => LightClientState | undefined
  readonly renewal: CheckpointRenewal
  readonly ethServers: Pick<EthServersSource, 'current'>
  /** The servers Gnosis Chain's light client asks, which its sentence names. */
  readonly gnosisServers: Pick<EthServersSource, 'current'>
  readonly hostAsleep: () => boolean
  readonly hostDown: () => string | undefined
  readonly switchedOff: () => boolean
  /** The order the host loads by (a test seam's conversion applied). */
  readonly loadOrder: () => readonly LoadRow[]
  /** The rows integrations brought, which say which of them read IPFS through a node on this computer. */
  readonly rowSources: () => readonly Pick<SchemeRowSource, 'row' | 'record' | 'scheme' | 'reachesNode'>[]
  readonly ipfsLookupService: () => boolean
  /** How many IPNS names the running host keeps findable for pages. */
  readonly ipfsKeptNames: () => number
}

export function createVerifierView (inputs: VerifierViewInputs): () => LightClientView {
  const { renewal } = inputs
  return () => {
    const fetchProblem = renewal.problem()
    const nodeUsed = ipfsNodeRowUsed(inputs.loadOrder(), inputs.rowSources())
    const servers = inputs.ethServers.current()
    const hostAsleep = inputs.hostAsleep()
    const hostDown = inputs.hostDown()
    const gnosis = inputs.gnosis()
    return lightClientView({
      lightClient: inputs.lightClient(),
      // A sleeping host reports no newer checkpoint, so the one it would start from is chosen again at the age it has now.
      checkpoint: hostAsleep ? renewal.choose() : renewal.chosen ?? renewal.choose(),
      ...(fetchProblem !== undefined && { checkpointFetchProblem: fetchProblem }),
      hostDown,
      hostAsleep: hostAsleep && hostDown === undefined,
      switchedOff: inputs.switchedOff(),
      ownServers: servers.own,
      ...(gnosis !== undefined && { gnosis: { status: gnosis, view: gnosisClientView(gnosis, Date.now(), inputs.gnosisServers.current().own) } }),
      ...(ethTestSeam() === undefined && { swarmNode: swarmNodeState() }),
      ...(nodeUsed && { ipfsNode: { state: ipfsNodeState(), lookupService: inputs.ipfsLookupService(), keptNames: hostAsleep || hostDown !== undefined ? 0 : inputs.ipfsKeptNames() } }),
      endpoints: { ...DEFAULT_ENDPOINTS, executionRpcs: servers.executionRpcs, consensusRpc: servers.consensusRpc, checkpointBeaconApis: renewal.servers(), swarmEndpoints: swarmEndpoints(ethTestSeam()), ...(nodeUsed && { ipfsNodeEndpoints: [ipfsNodeEndpoint()] }) }
    }, Date.now())
  }
}
