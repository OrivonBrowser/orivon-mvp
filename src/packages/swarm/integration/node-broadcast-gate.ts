// The gate on every transaction the Swarm node broadcasts. The node holds a key and is a program hostile peers can steer, and the browser sends
// what it asks through the standards' router, so this decides first. The browser buys no storage for the node, so nothing the node signs passes:
// every transaction is refused and counted by the first reason that applies, in fixed words that say what it was (the wrong chain, a key that is
// not the node's, xDAI attached, a contract that is not the xBZZ token or the postage stamp contract, a fee over the ceiling, a call that is not
// one of the four a purchase of storage makes, or one of those four).
import {
  GNOSIS_CHAIN_ID, POSTAGE_STAMP_ADDRESS, XBZZ_TOKEN_ADDRESS, SELECTORS,
  readApprove, readCreateBatch, readIncreaseDepth, readTopUp, selectorOf
} from '../../../protocols/swarm-node/postage.js'
import { readSignedTransaction } from './signed-transaction.js'
import type { SignedTransaction } from './signed-transaction.js'

/** The most gas one transaction may ask for, and the most it may pay per gas: a transaction over either is named for its fee. The node's own limits are 800,000 gas at 2 gwei. */
export const MAX_GAS = 1_000_000n
export const MAX_FEE_PER_GAS = 50_000_000_000n

/** Why a broadcast was refused, in fixed words: a report counts these and nothing else about a refused transaction. `no-purchase` is a call a purchase of storage makes: none is confirmed, because the browser offers none. */
export const REFUSALS = [
  'malformed', 'unsupported-type', 'no-purchase', 'wrong-chain', 'wrong-sender', 'value', 'other-contract', 'other-call', 'over-fee'
] as const
export type Refusal = typeof REFUSALS[number]

export type Verdict = { readonly allowed: true } | { readonly allowed: false, readonly reason: Refusal }

export interface BroadcastCounts {
  /** How many passed: none while the gate refuses every transaction, and counted from the verdicts all the same, so a change that lets one through shows. */
  readonly allowed: number
  readonly refused: Readonly<Record<Refusal, number>>
}

export interface BroadcastGate {
  /** Decides on the raw transaction a node sent. */
  check: (raw: unknown) => Verdict
  counts: () => BroadcastCounts
}

export interface NodeBroadcastGateDeps {
  /** The node's own wallet, `0x` and lowercase hex; undefined until its key exists. */
  readonly address: () => string | undefined
}

const refused = (reason: Refusal): Verdict => ({ allowed: false, reason })

/** Whether `tx` is one of the four calls a purchase of storage makes: the xBZZ token's `approve` of the postage stamp contract, or the postage contract's create, top-up and increase-depth. A call is read only when it is exactly one of them, with no byte over. */
function isPurchaseStep (tx: SignedTransaction): boolean {
  const { data } = tx
  if (tx.to === XBZZ_TOKEN_ADDRESS) return readApprove(data)?.spender === POSTAGE_STAMP_ADDRESS
  switch (selectorOf(data)) {
    case SELECTORS.createBatch: return readCreateBatch(data) !== null
    case SELECTORS.topUp: return readTopUp(data) !== null
    case SELECTORS.increaseDepth: return readIncreaseDepth(data) !== null
    default: return false
  }
}

export function createNodeBroadcastGate (deps: NodeBroadcastGateDeps): BroadcastGate {
  const refusals = Object.fromEntries(REFUSALS.map((reason) => [reason, 0])) as Record<Refusal, number>
  let allowed = 0

  function decide (raw: unknown): Verdict {
    if (!ArrayBuffer.isView(raw)) return refused('malformed')
    const read = readSignedTransaction(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
    if (!read.ok) return refused(read.reason === 'no-chain-id' ? 'wrong-chain' : read.reason)
    const { tx } = read
    if (tx.chainId !== GNOSIS_CHAIN_ID) return refused('wrong-chain')
    const node = deps.address()
    if (node === undefined || tx.from !== node) return refused('wrong-sender')
    if (tx.value !== 0n) return refused('value')
    if (tx.to !== XBZZ_TOKEN_ADDRESS && tx.to !== POSTAGE_STAMP_ADDRESS) return refused('other-contract')
    if (tx.gasLimit > MAX_GAS || tx.maxFeePerGas > MAX_FEE_PER_GAS) return refused('over-fee')
    if (tx.accessList.length > 0) return refused('unsupported-type')
    return refused(isPurchaseStep(tx) ? 'no-purchase' : 'other-call')
  }

  return {
    check (raw) {
      const verdict = decide(raw)
      if (verdict.allowed) allowed += 1
      else refusals[verdict.reason] += 1
      return verdict
    },
    counts: () => ({ allowed, refused: { ...refusals } })
  }
}
