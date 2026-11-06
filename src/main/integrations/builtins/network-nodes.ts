// The nodes Orivon runs for the person: the IPFS node, the Swarm node and the Ethereum light client. A site can use them
// and the person can put a node of their own before or after. The light client also sends a transaction the site signed.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const IPFS_NODE_ID = 'builtin:ipfs-node'
export const SWARM_NODE_ID = 'builtin:swarm-node'
export const HELIOS_ID = 'builtin:helios'

export const networkNodesSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: IPFS_NODE_ID, type: 'network-node', key: 'IPFS_0_1', name: "Orivon's IPFS node", provides: ['IPFS_0_1', 'IPFS_0_2'], installedAt: 0 },
  { builtIn: true, id: SWARM_NODE_ID, type: 'network-node', key: 'SWARM_0_1', name: "Orivon's Swarm node", provides: ['SWARM_0_1'], installedAt: 0 },
  { builtIn: true, id: HELIOS_ID, type: 'network-node', key: 'ETH_NET_0_1_READONLY', name: 'Ethereum light client', provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'], installedAt: 0 }
]
