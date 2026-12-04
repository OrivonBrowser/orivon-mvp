// The Swarm node as a kind of local node: its arguments, its YAML, its
// peer-count readiness and its one import of the browser, which are all the
// shared host needs from it.

import type { NodeKind } from '../../../protocols/local-node/kind.js'
import { NODE_CHAIN_IMPORT } from '@orivon/shim/wasi-p2/jco-output.js'
import { createChainImport } from './chain-import.js'
import { nodeArguments } from './config.js'
import { prepareDataDir } from './data-dir.js'
import { peerCountOfLog, watchReadiness } from './readiness.js'
import { SWARM_NODE_IDENTITY } from '../../../protocols/swarm-node/protocol.js'

export const SWARM_NODE: NodeKind = {
  ...SWARM_NODE_IDENTITY,
  arguments: nodeArguments,
  prepare: prepareDataDir,
  imports: ({ chain }) => ({ [NODE_CHAIN_IMPORT]: { request: createChainImport(chain) } }),
  watchReadiness: (deps) => {
    let logPeers: number | undefined
    const stop = watchReadiness({ ...deps, logPeers: () => logPeers })
    return { stop, onLog: (line) => { logPeers = peerCountOfLog(line) ?? logPeers } }
  }
}
