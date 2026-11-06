// The Bitcoin sends of this launch that were tried and that no node shows yet, and what a new payment owes them. A send the network has not shown may
// still be mined by a node that has it, so a payment built from other coins could be mined beside it and the person would pay twice. A new payment is
// therefore built against the coins such a send spends, so that at most one of the two can be mined, and is refused when that cannot be done. A send whose
// coins are not in the list of coins any more is not forgotten: it is read again by its id, and the payment goes on only when it is proved dead.

import { hexToBytes } from '@noble/hashes/utils.js'
import { readPsbt, viewInputsForFee } from '../../../wallet/btc/psbt-inspect.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { isUnresolvedSend, LegError, UnresolvedSendError } from './executor.js'
import type { LegState } from './executor.js'
import type { BtcPort, Coin } from './ports.js'
import { spendVerdict } from './spend-verdict.js'

/** Why a payment is refused while an earlier send from the same coins is unresolved and those coins cannot pay it. */
export const UNRESOLVED_REFUSAL = 'an earlier payment from this address was sent and the network has not shown it: it may still arrive, and the coins it spends cannot also pay this one'

/** Why a payment is refused when what the wallet built does not spend a coin of every unresolved send it was bound to. */
export const NOT_REPLACING_REFUSAL = 'the payment does not spend the coins of an earlier payment that the network has not shown, so both could be mined'

/** Why a payment is refused when a node shows an earlier send whose coins are no longer listed: that payment is going on, and these coins are not free to pay again. */
export const ARRIVED_REFUSAL = 'an earlier payment from this address has now been shown by the network, so this payment was not made: the earlier one is going on, and its coins are not free to pay again'

/** Why a payment is refused when an earlier send's coins are no longer listed and nothing says what became of it. */
export const UNREADABLE_REFUSAL = 'an earlier payment from this address was sent, its coins are no longer listed, and nothing proves what became of it, so this payment was not made: it could be mined beside the earlier one. Dismiss the earlier payment to pay again, knowing that both could then be mined'

/** A send the ledger holds: the coins it spends, as `<txid>:<index>`, and the address it was paid from. */
export interface HeldSend {
  readonly txid: string
  readonly from: string
  readonly outpoints: readonly string[]
}

export interface UnresolvedSends {
  /**
   * Notes where a Bitcoin leg is after a step. Its coins are held while a send of it was tried (`tried`) and it is `signed` or `broadcast` or was given up as one that may
   * still arrive; they are let go once any node shows it, and when it is done or ended otherwise.
   */
  track: (state: LegState, tried: boolean) => void
  /** Lets go of the send of a leg the person dismissed, or that was proved dead. */
  forget: (txid: string) => void
  /** The sends held, with the coins each spends. */
  sends: () => readonly HeldSend[]
  /** Whether this wallet signed the transaction: a spender of a coin that is one of these is proved to be the person's. */
  isOwn: (txid: string) => boolean
}

export function createUnresolvedSends (): UnresolvedSends {
  const held = new Map<string, HeldSend>()
  const own = new Set<string>()
  return {
    track (state, tried) {
      if (state.network !== 'bitcoin') return
      own.add(state.txid)
      const open = ((state.phase === 'signed' || state.phase === 'broadcast') && tried) || isUnresolvedSend(state)
      if (!open) { held.delete(state.txid); return }
      if (held.has(state.txid)) return
      const spends = readSpendingTransaction(hexToBytes(state.signedHex))
      if (spends !== null) held.set(state.txid, { txid: state.txid, from: state.from, outpoints: spends.inputs.map((input) => `${input.txid}:${String(input.index)}`) })
    },
    forget: (txid) => { held.delete(txid) },
    sends: () => [...held.values()],
    isOwn: (txid) => own.has(txid)
  }
}

type Spendable = { readonly txid: string, readonly index: number, readonly sats: number }

const keyOf = (coin: { readonly txid: string, readonly index: number }): string => `${coin.txid}:${String(coin.index)}`
const total = (coins: readonly Spendable[]): bigint => coins.reduce((sum, coin) => sum + BigInt(coin.sats), 0n)

/** What became of a send whose coins are not all listed: a node shows it, a block holds a transaction that is proved to spend one of them, or neither can be said. */
async function fateOf (btc: Pick<BtcPort, 'confirmations' | 'outspend' | 'raw'>, ledger: UnresolvedSends, send: HeldSend, missing: readonly string[], signal: AbortSignal): Promise<'arrived' | 'dead' | 'unknown'> {
  const shown = await btc.confirmations(send.txid, signal).catch((): undefined => undefined)
  if (shown !== undefined && shown !== null) return 'arrived'
  let dead = false
  for (const outpoint of missing) {
    const [txid = '', index = ''] = outpoint.split(':')
    const verdict = await spendVerdict({ btc, unresolved: ledger }, { txid, index: Number(index) }, send.txid, signal)
    if (verdict === 'self') return 'arrived'
    if (verdict === 'verified') dead = true
  }
  return dead ? 'dead' : 'unknown'
}

/**
 * The coins of the sends held that a payment from `from` must be built against, by coin (`<txid>:<index>`) to the id of the send that spends it. A send whose coins are all
 * listed binds the payment to them. One with a coin that is not listed (a node has it, or an address could not be read) is read again by its id before anything is built:
 * shown by a node, it refuses the payment and says so (`arrived`); proved dead by a spender, it is let go; otherwise the payment is refused, for nothing proves it cannot be mined
 * and its coins cannot be spent to replace it. Throws `UnresolvedSendError` and signs nothing.
 */
export async function heldFor (deps: { readonly btc: Pick<BtcPort, 'confirmations' | 'outspend' | 'raw'>, readonly unresolved?: UnresolvedSends }, from: string, coins: readonly Coin[], signal: AbortSignal): Promise<ReadonlyMap<string, string>> {
  const held = new Map<string, string>()
  const ledger = deps.unresolved
  if (ledger === undefined) return held
  const listed = new Set(coins.map(keyOf))
  for (const send of ledger.sends().filter((each) => each.from === from)) {
    const missing = send.outpoints.filter((outpoint) => !listed.has(outpoint))
    if (missing.length === 0) {
      for (const outpoint of send.outpoints) held.set(outpoint, send.txid)
      continue
    }
    const fate = await fateOf(deps.btc, ledger, send, missing, signal)
    if (fate === 'dead') { ledger.forget(send.txid); continue }
    throw new UnresolvedSendError(fate === 'arrived', fate === 'arrived' ? ARRIVED_REFUSAL : UNREADABLE_REFUSAL)
  }
  return held
}

/** The coins a PSBT spends, as `<txid>:<index>`. */
export function psbtInputs (psbt: Uint8Array): readonly string[] {
  const tx = readPsbt(psbt)
  return tx === null ? [] : viewInputsForFee(tx).map((view) => view.outpoint)
}

/** Whether a payment that spends `inputs` (`<txid>:<index>`) spends a coin of every send in `bound`. */
export function spendsEvery (inputs: readonly string[], held: ReadonlyMap<string, string>, bound: ReadonlySet<string>): boolean {
  const reached = new Set(inputs.flatMap((outpoint) => held.get(outpoint) ?? []))
  return [...bound].every((txid) => reached.has(txid))
}

/** The most times the wallet is asked again, without the other coins it picked, when it left the coin of a send out. */
const MAX_ROUNDS = 4

/**
 * Builds a payment of `needed` satoshis against the sends in `held`: from their coins alone when those can pay it, else from them and the rest, asked again without the other coins
 * the wallet picked when it left a coin of a send out. Whatever is built spends a coin of every send held, so that at most one of the payment and those sends can be mined, or the
 * payment is refused with the reason. With no coin of a send listed, the wallet is asked once with every coin.
 */
export async function buildAgainst<C extends Spendable, B> (coins: readonly C[], held: ReadonlyMap<string, string>, needed: bigint, build: (pool: readonly C[]) => Promise<B>, inputsOf: (built: B) => readonly string[]): Promise<{ readonly built: B, readonly pool: readonly C[] }> {
  const bound = coins.filter((coin) => held.has(keyOf(coin)))
  if (bound.length === 0) return { built: await build(coins), pool: coins }
  const sends = new Set(bound.map((coin) => held.get(keyOf(coin)) as string))
  let reason = UNRESOLVED_REFUSAL
  const refusedOrThrow = (error: unknown): void => { if (!(error instanceof LegError && error.kind === 'refused')) throw error }
  if (total(bound) >= needed) {
    try {
      const built = await build(bound)
      if (spendsEvery(inputsOf(built), held, sends)) return { built, pool: bound }
      reason = NOT_REPLACING_REFUSAL
    } catch (error) {
      refusedOrThrow(error)
    }
  }
  let pool: readonly C[] = coins
  for (let round = 0; round < MAX_ROUNDS && total(pool) >= needed; round += 1) {
    let built: B
    try {
      built = await build(pool)
    } catch (error) {
      refusedOrThrow(error)
      break
    }
    const inputs = inputsOf(built)
    if (spendsEvery(inputs, held, sends)) return { built, pool }
    reason = NOT_REPLACING_REFUSAL
    const picked = new Set(inputs)
    const next = pool.filter((coin) => held.has(keyOf(coin)) || !picked.has(keyOf(coin)))
    if (next.length === pool.length) break
    pool = next
  }
  throw new LegError('refused', reason)
}
