// What the network charges for what a payment is about to sign, as the active Crypto of its coin prices it. The browser names the moves and what a facilitator asked of them, and reckons nothing: the
// fee, what is kept back for it, the bound above which no payment is made and the words for it are the Crypto's.
import { untilAborted } from '../../payments/compose.js'
import { MAX_UNITS } from '../../payments/units.js'
import type { Priced } from '../../payments/facilitators/transfer.js'
import type { CryptoMoney, PricedMove } from '../wallet/crypto-money.js'

/**
 * What `moves` of the coin of `code` cost now, or undefined when nobody can say: no Crypto of it is on, it does not answer, it refuses (a fee it cannot read, or one above what Orivon pays), or what it
 * answers is no price: an amount above the most a payment can carry, or less kept back than the fee. A leg with no price is told as a fee that could not be read.
 */
export type PriceMoves = (code: string, moves: readonly PricedMove[], signal?: AbortSignal) => Promise<Priced | undefined>

/** A deposit to price where its address and amount are not known, at the least rate its facilitator asks. The memo is told by its size: a text of that many bytes stands for it. */
export const depositMove = ({ feeRate, memoBytes }: { readonly feeRate?: number | undefined, readonly memoBytes?: number | undefined }): PricedMove =>
  ({ kind: 'deposit', amount: '1', ...(feeRate === undefined ? {} : { feeRate: String(feeRate) }), ...(memoBytes === undefined ? {} : { memo: 'x'.repeat(memoBytes) }) })

/** The prices of moves for the site at an origin, each question held to `budgetMs`. The quotes of a plan are asked for side by side and many put the same question: it goes to the Crypto once. */
export function createPrices (money: (code: string, origin: string, signal: AbortSignal) => Pick<CryptoMoney, 'cost'> | undefined, budgetMs: number): (origin: string) => PriceMoves {
  const asking = new Map<string, Promise<Priced | undefined>>()
  const ask = async (origin: string, code: string, moves: readonly PricedMove[]): Promise<Priced | undefined> => {
    try {
      const limit = AbortSignal.timeout(budgetMs)
      const crypto = money(code, origin, limit)
      const answer = crypto === undefined ? undefined : await untilAborted(crypto.cost(moves), limit)
      if (answer?.ok !== true || !answer.value.ok) return undefined
      const { fee, reserve } = answer.value
      return fee <= MAX_UNITS && reserve <= MAX_UNITS && reserve >= fee ? { fee, reserve } : undefined
    } catch {
      return undefined
    }
  }
  return (origin) => async (code, moves, signal) => {
    const key = JSON.stringify([origin, code, moves])
    const asked = asking.get(key) ?? ask(origin, code, moves).finally(() => { asking.delete(key) })
    asking.set(key, asked)
    return await untilAborted(asked, signal)
  }
}
