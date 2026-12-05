// What the popover shows as the Swarm node's endpoint, and what it calls each node's endpoint. A test build runs neither node, so it shows none.

import { ethTestSeam } from './test-seam.js'
import type { EthTestSeam } from './test-seam.js'
import { swarmNodeEndpoint } from './swarm-node-subsystem.js'
import { ipfsNodeEndpoint } from './ipfs-node.js'

/** The Bee-API origin the popover shows for the Swarm node Orivon runs; none in a test build. */
export function swarmEndpoints (seam: EthTestSeam | undefined): readonly string[] {
  return seam === undefined ? [swarmNodeEndpoint()] : []
}

/** The nodes' own endpoints, by the name the popover gives them: only an ordinary build runs them (a test build's endpoints are fixtures and keep their own address). */
export function nodeEndpointNames (): Readonly<Record<string, string>> {
  if (ethTestSeam() !== undefined) return {}
  return { [ipfsNodeEndpoint()]: "Orivon's IPFS node", [swarmNodeEndpoint()]: "Orivon's Swarm node" }
}
