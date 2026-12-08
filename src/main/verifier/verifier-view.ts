// What the Settings section says about the nodes this computer runs: the facts the subsystem holds, handed in as
// getters, are read each time a view is drawn and put into words by `status-view.ts`. Tied to Electron only through the node subsystems it reads
// the state of. The Ethereum light client is a package's integration, so its condition is its row's (Integrations, Available networks), never this view's.

import type { LoadRow } from '../../protocols/resolution/load-order.js'
import { DEFAULT_ENDPOINTS } from './endpoints.js'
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
  /** The order the host loads by (a test seam's conversion applied). */
  readonly loadOrder: () => readonly LoadRow[]
  /** The rows integrations brought, which say which of them read IPFS through a node on this computer. */
  readonly rowSources: () => readonly Pick<SchemeRowSource, 'row' | 'record' | 'scheme' | 'reachesNode'>[]
  readonly ipfsLookupService: () => boolean
  /** How many IPNS names the running host keeps findable for pages: none while no host runs. */
  readonly ipfsKeptNames: () => number
}

/** What the evidence of a name says while the verifier has nothing to tell of it in the tab: the verifier host's own condition, since no light client of the host decides it. */
export function hostConditionWords (hostDown: string | undefined): string {
  return hostDown === undefined ? 'The verifier has not loaded it in this tab yet.' : `The verifier is not running: ${hostDown}.`
}

export function createVerifierView (inputs: VerifierViewInputs): () => LightClientView {
  return () => {
    const nodeUsed = ipfsNodeRowUsed(inputs.loadOrder(), inputs.rowSources())
    return lightClientView({
      ...(ethTestSeam() === undefined && { swarmNode: swarmNodeState() }),
      ...(nodeUsed && { ipfsNode: { state: ipfsNodeState(), lookupService: inputs.ipfsLookupService(), keptNames: inputs.ipfsKeptNames() } }),
      endpoints: { gateways: DEFAULT_ENDPOINTS.gateways, ipnsNameServices: DEFAULT_ENDPOINTS.ipnsNameServices, dnsOverHttps: DEFAULT_ENDPOINTS.dnsOverHttps, swarmEndpoints: swarmEndpoints(ethTestSeam()), ...(nodeUsed && { ipfsNodeEndpoints: [ipfsNodeEndpoint()] }) }
    })
  }
}
