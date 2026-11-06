// The gate on every transaction the Swarm node broadcasts. The node holds a key and is a program hostile peers can steer, and the browser sends
// what it asks through the standards' router, so this decides first. A transaction passes only when the person confirmed a purchase that names it:
// the postage stamp contract's call, or the xBZZ token's `approve` of that contract, signed by the node's own wallet for Gnosis Chain, with no
// xDAI attached, within the amounts and the fee ceiling, once, while that purchase's window is open. Everything else is refused and counted by reason.
import {
  GNOSIS_CHAIN_ID, POSTAGE_BUCKET_DEPTH, POSTAGE_STAMP_ADDRESS, SELECTORS, XBZZ_TOKEN_ADDRESS,
  planCost, readApprove, readCreateBatch, readIncreaseDepth, readTopUp, selectorOf
} from '../../protocols/swarm-node/postage.js'
import { readSignedTransaction } from './signed-transaction.js'
import type { SignedTransaction } from './signed-transaction.js'

/** How long a confirmed purchase may broadcast: the node's own bound on a whole buy is five minutes (`crates/ant-gateway/src/chain.rs` 1226). */
export const PURCHASE_WINDOW_MS = 6 * 60_000
/** The most gas one transaction may ask for, and the most it may pay per gas: with these a transaction costs at most 0.05 xDAI. The node's own limits are 800,000 gas at 2 gwei. */
export const MAX_GAS = 1_000_000n
export const MAX_FEE_PER_GAS = 50_000_000_000n
/** How many broadcasts that passed are remembered, to refuse one sent again. */
const PASSED_HISTORY = 64

/** What the person confirmed. `buy` is a new batch; `extend` tops a batch up and, with `newDepth`, makes it larger. Amounts are PLUR per chunk. */
export type Purchase =
  | { readonly kind: 'buy', readonly depth: number, readonly amountPerChunk: bigint, readonly immutable: boolean }
  | { readonly kind: 'extend', readonly batchId: string, readonly depth: number, readonly amountPerChunk: bigint, readonly newDepth?: number }

/** Why a broadcast was refused, in fixed words: a report counts these and nothing else about a refused transaction. */
export const REFUSALS = [
  'malformed', 'unsupported-type', 'no-purchase', 'window-closed', 'replay', 'wrong-chain', 'wrong-sender', 'value',
  'other-contract', 'other-call', 'over-fee', 'over-amount', 'not-the-purchase', 'already-used'
] as const
export type Refusal = typeof REFUSALS[number]

export type Verdict = { readonly allowed: true } | { readonly allowed: false, readonly reason: Refusal }

export interface BroadcastCounts {
  readonly allowed: number
  readonly refused: Readonly<Record<Refusal, number>>
}

export interface BroadcastGate {
  /** Decides on the raw transaction a node sent and, when it passes, uses up the step of the purchase it was. */
  check: (raw: unknown) => Verdict
  counts: () => BroadcastCounts
}

export interface NodeBroadcastGate extends BroadcastGate {
  /** Opens the window of a purchase the person confirmed; false while another purchase's window is open. */
  open: (purchase: Purchase) => boolean
  /** Ends the window now. */
  close: () => void
  isOpen: () => boolean
}

export interface NodeBroadcastGateDeps {
  /** The node's own wallet, `0x` and lowercase hex; undefined until its key exists. */
  readonly address: () => string | undefined
  readonly now?: () => number
  readonly windowMs?: number
}

type Step = 'approve' | 'create' | 'topUp' | 'increaseDepth'
type Found = { readonly step: Step } | { readonly reason: Refusal }

interface Window {
  readonly purchase: Purchase
  readonly closesAt: number
  readonly used: Set<Step>
}

const refused = (reason: Refusal): Verdict => ({ allowed: false, reason })
const no = (reason: Refusal): Found => ({ reason })
const is = (step: Step): Found => ({ step })

/** Which step of the purchase `tx` is, or why it is none. A call is read only when it is exactly one of the four, with no byte over. */
function stepOf (tx: SignedTransaction, purchase: Purchase, node: string): Found {
  const { data } = tx
  if (tx.to === XBZZ_TOKEN_ADDRESS) {
    const call = readApprove(data)
    if (call === null) return no('other-call')
    if (call.spender !== POSTAGE_STAMP_ADDRESS) return no('not-the-purchase')
    return call.amount > planCost(purchase.amountPerChunk, purchase.depth) ? no('over-amount') : is('approve')
  }
  switch (selectorOf(data)) {
    case SELECTORS.createBatch: {
      const call = readCreateBatch(data)
      if (call === null) return no('other-call')
      if (purchase.kind !== 'buy' || call.owner !== node || call.depth !== purchase.depth || call.bucketDepth !== POSTAGE_BUCKET_DEPTH || call.immutable !== purchase.immutable) return no('not-the-purchase')
      return call.amountPerChunk > purchase.amountPerChunk ? no('over-amount') : is('create')
    }
    case SELECTORS.topUp: {
      const call = readTopUp(data)
      if (call === null) return no('other-call')
      if (purchase.kind !== 'extend' || call.batchId !== purchase.batchId) return no('not-the-purchase')
      return call.amountPerChunk > purchase.amountPerChunk ? no('over-amount') : is('topUp')
    }
    case SELECTORS.increaseDepth: {
      const call = readIncreaseDepth(data)
      if (call === null) return no('other-call')
      if (purchase.kind !== 'extend' || purchase.newDepth === undefined || call.batchId !== purchase.batchId || call.depth !== purchase.newDepth) return no('not-the-purchase')
      return is('increaseDepth')
    }
    default: return no('other-call')
  }
}

export function createNodeBroadcastGate (deps: NodeBroadcastGateDeps): NodeBroadcastGate {
  const now = deps.now ?? Date.now
  const windowMs = deps.windowMs ?? PURCHASE_WINDOW_MS
  const passed: string[] = []
  const refusals = Object.fromEntries(REFUSALS.map((reason) => [reason, 0])) as Record<Refusal, number>
  let allowed = 0
  let current: Window | undefined
  /** Whether the last window ended by the clock rather than by its purchase ending. */
  let lapsed = false

  const live = (): Window | undefined => {
    if (current !== undefined && now() >= current.closesAt) {
      current = undefined
      lapsed = true
    }
    return current
  }

  function decide (raw: unknown): Verdict {
    if (!ArrayBuffer.isView(raw)) return refused('malformed')
    const read = readSignedTransaction(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
    if (!read.ok) return refused(read.reason === 'no-chain-id' ? 'wrong-chain' : read.reason)
    const { tx } = read
    const window = live()
    if (window === undefined) return refused(lapsed ? 'window-closed' : 'no-purchase')
    if (passed.includes(tx.hash)) return refused('replay')
    if (tx.chainId !== GNOSIS_CHAIN_ID) return refused('wrong-chain')
    const node = deps.address()
    if (node === undefined || tx.from !== node) return refused('wrong-sender')
    if (tx.value !== 0n) return refused('value')
    if (tx.to !== XBZZ_TOKEN_ADDRESS && tx.to !== POSTAGE_STAMP_ADDRESS) return refused('other-contract')
    if (tx.gasLimit > MAX_GAS || tx.maxFeePerGas > MAX_FEE_PER_GAS) return refused('over-fee')
    if (tx.accessList.length > 0) return refused('unsupported-type')
    const found = stepOf(tx, window.purchase, node)
    if ('reason' in found) return refused(found.reason)
    if (window.used.has(found.step)) return refused('already-used')
    window.used.add(found.step)
    passed.push(tx.hash)
    if (passed.length > PASSED_HISTORY) passed.shift()
    return { allowed: true }
  }

  return {
    check (raw) {
      const verdict = decide(raw)
      if (verdict.allowed) allowed += 1
      else refusals[verdict.reason] += 1
      return verdict
    },
    open (purchase) {
      if (live() !== undefined) return false
      current = { purchase, closesAt: now() + windowMs, used: new Set() }
      lapsed = false
      return true
    },
    close () {
      current = undefined
      lapsed = false
    },
    isOpen: () => live() !== undefined,
    counts: () => ({ allowed, refused: { ...refusals } })
  }
}
