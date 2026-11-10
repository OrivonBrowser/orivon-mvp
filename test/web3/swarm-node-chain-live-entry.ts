// Bundled and run by ./e2e-swarm-node-live.test.ts as a Node process with JSPI: the Swarm node, started as the local-node host starts it, with the
// config the product writes (a chain endpoint the node never dials, no wallet history scan) and the parent as its only way to the chain.
// Its messages to the parent are the ones the utility process posts, plus `log` for each line the node writes.

import { createParentChain } from '../../src/protocols/local-node/chain-source.js'
import type { LocalNodeConfig, ToNode } from '../../src/protocols/local-node/protocol.js'
import { startNode } from '../../src/protocols/local-node/service.js'
import { SWARM_NODE } from '../../src/protocols/swarm-node/kind.js'

const config = JSON.parse(process.argv[2] ?? '{}') as LocalNodeConfig
const send = (message: unknown): void => { process.send?.(message) }
const listeners: Array<(message: ToNode) => void> = []
process.on('message', (message) => { for (const listener of listeners) listener(message as ToNode) })

startNode(SWARM_NODE, config, {
  post: send,
  chain: createParentChain({ post: send, listen: (listener) => { listeners.push(listener) } }),
  onLog: (line) => { send({ type: 'log', line }) }
}).catch((error: unknown) => { send({ type: 'failed', stage: 'start', message: error instanceof Error ? error.message : String(error) }) })
