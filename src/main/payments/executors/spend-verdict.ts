// What a node's word about the spender of a coin comes to. A coin spent by another transaction ends a send that spends it, so the word is believed only when the spender is proved:
// it is a transaction this wallet signed that spends the coin and that a node showed (its leg is confirming or done), or one the ledger does not know whose bytes carry the person's
// own signature for the coin (`spender-proof.ts`). Every other spender waits, and so does a transaction the ledger knows that does not spend the coin, that no node showed, or whose leg ended.

import { SUPERSEDED_CONFIRMATIONS } from './executor.js'
import type { BtcPort } from './ports.js'
import { spenderSigns } from './spender-proof.js'
import type { UnresolvedSends } from './unresolved-sends.js'

/**
 * `verified`: another transaction that blocks hold, proved to be the person's, spends the coin. `self`: the transaction asked about spends it. `unproven`: another spends it and nothing proves it
 * is the person's or that enough blocks hold it. `unspent`: the node lists nothing that spends it. `unsaid`: the node could not say, or does not know the transaction the coin is in.
 */
export type SpendVerdict = 'verified' | 'self' | 'unproven' | 'unspent' | 'unsaid'

export interface SpendReads {
  readonly btc: Pick<BtcPort, 'outspend' | 'raw'>
  readonly unresolved?: UnresolvedSends
}

export async function spendVerdict (deps: SpendReads, coin: { readonly txid: string, readonly index: number }, send: string, signal: AbortSignal): Promise<SpendVerdict> {
  const found = await deps.btc.outspend(coin.txid, coin.index, signal).catch((): undefined => undefined)
  if (found === undefined || found === null) return 'unsaid'
  if (!found.spent) return 'unspent'
  if (found.txid === send) return 'self'
  if (found.confirmations < SUPERSEDED_CONFIRMATIONS) return 'unproven'
  // A transaction the ledger knows is believed only when it spends the coin and a node showed it, whatever its bytes carry; a spender the ledger does not know carries the person's signature, or it is not believed.
  const own = deps.unresolved?.spenderOf(found.txid, coin) ?? 'unknown'
  if (own === 'proved') return 'verified'
  if (own === 'refused') return 'unproven'
  const raw = await deps.btc.raw(found.txid, signal).catch((): null => null)
  return raw !== null && await spenderSigns(raw, found.txid, coin, async (txid) => await deps.btc.raw(txid, signal)) ? 'verified' : 'unproven'
}
