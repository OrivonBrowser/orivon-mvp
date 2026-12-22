// What payments cost before they are built: each at the node's rate, or the rate a deposit asks when that is higher, over the size of a few inputs, the payment and the change. What a payment
// really pays is what its inputs leave over, which `build` answers.
import { boundsWords, btcFeeOf, btcRateInBounds, DEPOSIT_RATE_TOO_HIGH_WORDS } from './fees.js'
import { btcMove } from './move.js'
import type { BtcNode } from './node.js'

export type CostReply =
  | { readonly ok: true, readonly fee: string, readonly reserve: string }
  | { readonly ok: false, readonly words: string }

export async function btcCost (node: BtcNode, moves: readonly unknown[]): Promise<CostReply> {
  const read = moves.map(btcMove)
  if (read.length === 0 || read.some((move) => move === null)) return { ok: false, words: 'this is not a Bitcoin payment' }
  const rate = await node.feeRate()
  if (!btcRateInBounds(rate)) return { ok: false, words: boundsWords(rate) }
  let fee = 0n
  for (const move of read) {
    const paid = Math.max(rate, move?.feeRate ?? 0)
    if (!btcRateInBounds(paid)) return { ok: false, words: DEPOSIT_RATE_TOO_HIGH_WORDS }
    fee += btcFeeOf(paid)
  }
  return { ok: true, fee: fee.toString(), reserve: fee.toString() }
}
