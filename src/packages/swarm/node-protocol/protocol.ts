// What the shell says about the Swarm node, on top of what every local node
// says (../../../protocols/local-node/protocol.ts).

import type { NodeIdentity } from '../../../protocols/local-node/kind.js'

export const SWARM_NODE_IDENTITY: NodeIdentity = { name: 'swarm-node', noun: 'Swarm node' }
