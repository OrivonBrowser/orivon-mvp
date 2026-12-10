// What the popover shows as each node's endpoint, and what it calls each node's endpoint. A test build runs no node, so it shows none.

import { ethTestSeam } from './test-seam.js'
import { lentEndpointNames } from './local-nodes.js'
import { ipfsNodeEndpoint } from './ipfs-node.js'

/** The nodes' own endpoints, by the name the popover gives them: only an ordinary build runs them (a test build's endpoints are fixtures and keep their own address). */
export function nodeEndpointNames (): Readonly<Record<string, string>> {
  const seam = ethTestSeam()
  if (seam !== undefined) return {}
  return { [ipfsNodeEndpoint()]: "Orivon's IPFS node", ...lentEndpointNames(seam) }
}
