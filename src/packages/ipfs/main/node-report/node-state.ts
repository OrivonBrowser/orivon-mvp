// What the IPFS package's section of the bug report states of the node (`node`): its state, why it is off or failed as a closed word, and the peers it counts. The node's reason is a sentence
// that can name the node or its port, so only the word it is told apart by is stated, `other` for any sentence but these. Not tied to Electron.
import type { LocalNodeState } from '../../../../protocols/local-node/protocol.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'

/** The words each sentence of the node's reason is told apart by (`../node-subsystem.ts`, `main/verifier/page-node.ts`). */
const REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [/^IPFS is read from public gateways|^Orivon's IPFS node is Off in /, 'switched-off'],
  [/^a test build/, 'test-build'],
  [/^Orivon's IPFS node is not installed/, 'not-installed'],
  [/is turned off in Integrations$/, 'turned-off'],
  [/is held by another program or integration/, 'port-held']
]

const NODE_STATES = ['off', 'starting', 'ready', 'failed'] as const

/** Every word the group may hold, and its keys. */
export const NODE_STATE_WORDS: readonly string[] = ['node', 'state', 'reason', 'peers', 'other', ...NODE_STATES, ...REASONS.map(([, word]) => word)]

export function nodeStateOf (node: LocalNodeState): ReportSection {
  const reason = 'reason' in node ? node.reason : undefined
  const peers = 'peers' in node ? node.peers : undefined
  return {
    state: NODE_STATES.includes(node.state) ? node.state : 'other',
    ...(reason === undefined ? {} : { reason: REASONS.find(([pattern]) => pattern.test(reason))?.[1] ?? 'other' }),
    ...(peers === undefined || !Number.isFinite(peers) || peers < 0 ? {} : { peers: Math.round(peers) })
  }
}
