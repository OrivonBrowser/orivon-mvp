// The node's one import of the browser, the chain, answered by the package's own call of `GNOSIS_NET_0_1` on the grant the person gave it. It is the answerer the node always had
// (which functions may be asked, how many at once, one try each, a bound on each) over that call instead of the browser's router, and a transaction the node sends still goes to the
// broadcast gate first: a gate that no purchase has opened refuses it.
import type { StandardRouter } from '../../../main/standards/standard-router.js'
import { createNodeBroadcastGate } from '../../../main/verifier/node-broadcast-gate.js'
import type { NodeBroadcastGate } from '../../../main/verifier/node-broadcast-gate.js'
import { createNodeChainAnswerer } from '../../../main/verifier/node-chain-answerer.js'
import type { ChainCallCounts } from '../../../main/verifier/node-chain-answerer.js'
import type { ChainAnswer } from '../../../protocols/local-node/protocol.js'
import { CHAIN_FUNCTIONS, GNOSIS_NET_CODE } from '../../../protocols/swarm-node/chain-mapper.js'

/** One function of the chain's code, asked on the package's own behalf; rejects as a failed call does, with an OrivonError code. */
export type ChainCall = (code: string, fn: string, args: readonly unknown[], signal: AbortSignal) => Promise<unknown>

export interface NodeChain {
  readonly answer: ChainAnswer
  readonly gate: NodeBroadcastGate
  readonly counts: () => ChainCallCounts
  /** The node is gone: every call in flight is stopped. */
  readonly stop: () => void
}

export function createNodeChain (call: ChainCall, wallet: () => string | undefined = () => undefined): NodeChain {
  const gate = createNodeBroadcastGate({ address: wallet })
  const callInternal: Pick<StandardRouter, 'callInternal'>['callInternal'] = async (_principal, code, fn, args, options) => await call(code, fn, args, options?.signal ?? new AbortController().signal)
  const answerer = createNodeChainAnswerer({ router: () => ({ callInternal }), code: GNOSIS_NET_CODE, functions: CHAIN_FUNCTIONS, broadcast: gate })
  let ids = 0
  return {
    answer: async (fn, args) => await new Promise((resolve) => { ids += 1; answerer.answer({ id: ids, fn, args }, resolve) }),
    gate,
    counts: () => answerer.counts(),
    stop: () => { answerer.stop() }
  }
}
