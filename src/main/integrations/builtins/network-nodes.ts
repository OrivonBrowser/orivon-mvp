// The nodes Orivon runs for the person: the IPFS node, the Swarm node and Helios, the Ethereum light client. A site can use them
// and the person can put a node of their own before or after. Helios also sends a transaction the site signed.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const IPFS_NODE_ID = 'builtin:ipfs-node'
export const SWARM_NODE_ID = 'builtin:swarm-node'
export const HELIOS_ID = 'builtin:helios'
/** What the person reads for the Ethereum light client, on its row and in the question its provider answers. */
export const HELIOS_NAME = 'Helios'

export const networkNodesSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: IPFS_NODE_ID, type: 'network-node', key: 'IPFS_0_1', name: "Orivon's IPFS node", provides: ['IPFS_0_1', 'IPFS_0_2'], installedAt: 0 },
  { builtIn: true, id: SWARM_NODE_ID, type: 'network-node', key: 'SWARM_0_1', name: "Orivon's Swarm node", provides: ['SWARM_0_1'], installedAt: 0 },
  { builtIn: true, id: HELIOS_ID, type: 'network-node', key: 'ETH_NET_0_1_READONLY', name: HELIOS_NAME, provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'], installedAt: 0 }
]
