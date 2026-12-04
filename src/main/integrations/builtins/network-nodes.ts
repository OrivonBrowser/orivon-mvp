// The nodes Orivon runs for the person: the IPFS node, the Swarm node and the light clients of Ethereum (Helios) and of Gnosis Chain. A site can use them
// and the person can put a node of their own before or after. A light client also sends a transaction the site signed.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'

export const IPFS_NODE_ID = 'builtin:ipfs-node'
export const SWARM_NODE_ID = 'builtin:swarm-node'
export const HELIOS_ID = 'builtin:helios'
export const GNOSIS_LIGHT_CLIENT_ID = 'builtin:gnosis-light-client'
/** What the person reads for Gnosis Chain's light client, on its row and in the question its provider answers. */
export const GNOSIS_LIGHT_CLIENT_NAME = 'Gnosis Chain light client'
/** What the person reads for the Ethereum light client, on its row and in the question its provider answers. */
export const HELIOS_NAME = 'Helios'

export const networkNodesSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: IPFS_NODE_ID, type: 'network-node', key: 'IPFS_0_1', name: "Orivon's IPFS node", provides: ['IPFS_0_1', 'IPFS_0_2'], installedAt: 0 },
  { builtIn: true, id: SWARM_NODE_ID, type: 'network-node', key: 'SWARM_0_1', name: "Orivon's Swarm node", provides: ['SWARM_0_1', 'SWARM_0_2'], installedAt: 0 },
  { builtIn: true, id: HELIOS_ID, type: 'network-node', key: 'ETH_NET_0_1_READONLY', name: HELIOS_NAME, provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1', 'SEPOLIA_NET_0_1_READONLY', 'SEPOLIA_NET_0_1', 'HOODI_NET_0_1_READONLY', 'HOODI_NET_0_1'], installedAt: 0 },
  { builtIn: true, id: GNOSIS_LIGHT_CLIENT_ID, type: 'network-node', key: 'GNOSIS_NET_0_1_READONLY', name: GNOSIS_LIGHT_CLIENT_NAME, provides: ['GNOSIS_NET_0_1_READONLY', 'GNOSIS_NET_0_1'], installedAt: 0 }
]
