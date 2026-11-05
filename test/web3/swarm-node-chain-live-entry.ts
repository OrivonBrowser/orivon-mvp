// Bundled and run by ./e2e-swarm-node-live.test.ts as a Node process with JSPI: the Swarm node, started as the local-node host starts it, with a
// config that sets a chain endpoint the node never dials (the host answers every chain request), no wallet history scan (a scan would keep the
// parent answering thousands of log reads, hiding what one held call does), and the parent as its only way to the chain.
// Its messages to the parent are the ones the utility process posts, plus `log` for each line the node writes.

import { appendFile } from 'node:fs/promises'
import { join } from 'node:path'
import { createParentChain } from '../../src/protocols/local-node/chain-source.js'
import type { LocalNodeConfig, ToNode } from '../../src/protocols/local-node/protocol.js'
import { startNode } from '../../src/protocols/local-node/service.js'
import { CONFIG_FILE, nodeArguments, prepareDataDir } from '../../src/protocols/swarm-node/config.js'
import { SWARM_NODE } from '../../src/protocols/swarm-node/kind.js'

/** A name that never resolves: the node must read the chain through the host, not by this address. */
const PLACEHOLDER_ENDPOINT = 'https://gnosis.chain.invalid'

const config = JSON.parse(process.argv[2] ?? '{}') as LocalNodeConfig
const send = (message: unknown): void => { process.send?.(message) }
const listeners: Array<(message: ToNode) => void> = []
process.on('message', (message) => { for (const listener of listeners) listener(message as ToNode) })

const kind = {
  ...SWARM_NODE,
  arguments: () => [...nodeArguments(), '--no-auto-chequebook', '--gnosis-logs-rpc-url='],
  prepare: async (dataDir: string, apiPort: number) => {
    await prepareDataDir(dataDir, apiPort)
    await appendFile(join(dataDir, CONFIG_FILE), `blockchain-rpc-endpoint: ${PLACEHOLDER_ENDPOINT}\n`)
  }
}

startNode(kind, config, {
  post: send,
  chain: createParentChain({ post: send, listen: (listener) => { listeners.push(listener) } }),
  onLog: (line) => { send({ type: 'log', line }) }
}).catch((error: unknown) => { send({ type: 'failed', stage: 'start', message: error instanceof Error ? error.message : String(error) }) })
