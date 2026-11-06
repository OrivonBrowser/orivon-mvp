// The Bitcoin sends of this launch that were tried and that no node shows yet, and what a new payment owes them. A send the network has not shown may
// still be mined by a node that has it, so a payment built from other coins could be mined beside it and the person would pay twice. A new payment is
// therefore built from the coins such a send spends, so that at most one of the two can be mined, and is refused when those coins cannot pay it.

import { hexToBytes } from '@noble/hashes/utils.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { isUnresolvedSend } from './executor.js'
import type { LegState } from './executor.js'

/** Why a payment is refused while an earlier send from the same coins is unresolved and those coins cannot pay it. */
export const UNRESOLVED_REFUSAL = 'an earlier payment from this address was sent and the network has not shown it: it may still arrive, and the coins it spends cannot also pay this one'

/** Why a payment is refused when what the wallet built does not spend a coin of every unresolved send it was bound to. */
export const NOT_REPLACING_REFUSAL = 'the payment does not spend the coins of an earlier payment that the network has not shown, so both could be mined'

export interface UnresolvedSends {
  /**
   * Notes where a Bitcoin leg is after a step. Its coins are held while a send of it was tried (`tried`) and it is `signed` or `broadcast` or was given up as one that may
   * still arrive; they are let go once any node shows it, and when it is done or ended otherwise.
   */
  track: (state: LegState, tried: boolean) => void
  /** Lets go of the send of a leg the person dismissed. */
  forget: (txid: string) => void
  /** Each coin held (`<txid>:<index>`) with the id of the send that spends it. */
  coins: () => ReadonlyMap<string, string>
}

export function createUnresolvedSends (): UnresolvedSends {
  const held = new Map<string, readonly string[]>()
  return {
    track (state, tried) {
      const open = state.network === 'bitcoin' && (((state.phase === 'signed' || state.phase === 'broadcast') && tried) || isUnresolvedSend(state))
      if (!open) { held.delete(state.txid); return }
      if (held.has(state.txid)) return
      const spends = readSpendingTransaction(hexToBytes(state.signedHex))
      if (spends !== null) held.set(state.txid, spends.inputs.map((input) => `${input.txid}:${String(input.index)}`))
    },
    forget: (txid) => { held.delete(txid) },
    coins: () => new Map([...held].flatMap(([txid, outpoints]) => outpoints.map((outpoint): [string, string] => [outpoint, txid])))
  }
}

type Spendable = { readonly txid: string, readonly index: number, readonly sats: number }

export type Pool<T> = { readonly ok: true, readonly coins: readonly T[], readonly bound: ReadonlySet<string> } | { readonly ok: false, readonly reason: string }

/**
 * The coins a payment of `needed` satoshis may be built from. Where no unresolved send spends a coin that is still spendable, all of `coins`. Where one does, only
 * those coins, so that the payment spends a coin an unresolved send spends; `bound` names the sends it must spend a coin of. Refused when those coins hold less than `needed`.
 */
export function poolFor<T extends Spendable> (coins: readonly T[], held: ReadonlyMap<string, string>, needed: bigint): Pool<T> {
  const bound = coins.filter((coin) => held.has(`${coin.txid}:${String(coin.index)}`))
  if (bound.length === 0) return { ok: true, coins, bound: new Set() }
  if (bound.reduce((sum, coin) => sum + BigInt(coin.sats), 0n) < needed) return { ok: false, reason: UNRESOLVED_REFUSAL }
  return { ok: true, coins: bound, bound: new Set(bound.map((coin) => held.get(`${coin.txid}:${String(coin.index)}`) as string)) }
}

/** Whether a payment that spends `inputs` (`<txid>:<index>`) spends a coin of every send in `bound`. */
export function spendsEvery (inputs: readonly string[], held: ReadonlyMap<string, string>, bound: ReadonlySet<string>): boolean {
  const reached = new Set(inputs.flatMap((outpoint) => held.get(outpoint) ?? []))
  return [...bound].every((txid) => reached.has(txid))
}
