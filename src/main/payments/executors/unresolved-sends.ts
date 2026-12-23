// The Bitcoin sends of this launch that were tried and that no node shows yet, and what a new payment owes them. A send the network has not shown may
// still be mined by a node that has it, so a payment built from other coins could be mined beside it and the person would pay twice. A new payment is
// therefore built against the coins such a send spends, so that at most one of the two can be mined, and is refused when that cannot be done. A send whose
// coins are not in the list of coins any more is not forgotten: it is read again by its id, and the payment goes on only when it is proved dead.

import { hexToBytes } from '@noble/hashes/utils.js'
import { readPsbt, viewInputsForFee } from '../../../wallet/btc/psbt-inspect.js'
import { readSpendingTransaction } from '../../../wallet/btc/swap-spend.js'
import { createLabels } from './log-labels.js'
import { currentPayment, paymentLine } from './payment-scope.js'
import { isLateArrival, isUnresolvedSend, LegError, UnresolvedSendError } from './executor.js'
import type { LegState } from './executor.js'
import type { BtcPort, Coin } from './ports.js'
import { spendVerdict } from './spend-verdict.js'

/** Why a payment is refused while an earlier send from the same address may still be mined and the payment cannot be built against its coins: they cannot also pay it, or are no longer listed. */
export const UNRESOLVED_REFUSAL = 'this payment was not made: an earlier payment from this address was sent and nothing proves what became of it, so it may still arrive, and this one could be mined beside it. Dismiss the earlier payment to pay again, knowing that both could then be mined'

/** Why a payment is refused when what the wallet built does not spend a coin of every unresolved send it was bound to. */
export const NOT_REPLACING_REFUSAL = 'this payment was not sent: it would have been paid from other coins than an earlier payment that the network has not shown, and both could then be mined'

/** Why a payment is refused when a node shows an earlier send whose coins are no longer listed: that payment is going on, and these coins are not free to pay again. */
export const ARRIVED_REFUSAL = 'an earlier payment from this address has now been shown by the network, so this payment was not made: the earlier one is going on, and its coins are not free to pay again'

/** Why a payment is refused when an earlier send's coins are no longer listed and nothing says what became of it. */
export const UNREADABLE_REFUSAL = 'an earlier payment from this address was sent, its coins are no longer listed, and nothing proves what became of it, so this payment was not made: it could be mined beside the earlier one. Dismiss the earlier payment to pay again, knowing that both could then be mined'

/** A send the ledger holds: the coins it spends, as `<txid>:<index>`, the address it was paid from, and its leg as it was when it was first held, which what became of it is read by. */
export interface HeldSend {
  readonly txid: string
  readonly from: string
  readonly outpoints: readonly string[]
  readonly leg: LegState
}

/**
 * What the ledger says of a transaction a node names as the spender of a coin: `proved` when it is a transaction the ledger knows that spends the coin and that a node showed (its leg is
 * confirming or done), `refused` when it is one the ledger knows that does not spend the coin, or that no node showed, or whose leg ended or was let go (never believed, whatever its
 * bytes carry: a send that was only tried may never be mined), `unknown` when it is none the ledger knows. The ledger is told of every Bitcoin send in the payments file at the start
 * of a launch, those that ended included.
 */
export type SpenderStanding = 'proved' | 'refused' | 'unknown'

export interface UnresolvedSends {
  /**
   * Notes where a Bitcoin leg is after a step. Its coins are held while a send of it was tried (`tried`) and it is `signed` or `broadcast`, was given up as one that may
   * still arrive, or was shown by a node after that and is not done yet; they are let go when it is done or ended otherwise. A step whose `signal` has aborted (the person
   * dismissed its payment, or the runner stopped) notes nothing: what it saw is no longer anyone's.
   */
  track: (state: LegState, tried: boolean, signal?: AbortSignal) => void
  /** Lets go of the send of a leg the person dismissed, or that was proved dead; `why` is logged when a held send was let go. */
  forget: (txid: string, why?: string) => void
  /** The sends held, with the coins each spends. */
  sends: () => readonly HeldSend[]
  /** What this launch's own record says of `txid` as the spender of `coin`. */
  spenderOf: (txid: string, coin: { readonly txid: string, readonly index: number }) => SpenderStanding
  /** A short name for a send that a log line may carry: `send #n`, an index local to this launch, never its transaction id. */
  label: (txid: string) => string
}

interface Signed {
  readonly outpoints: readonly string[]
  /** Whether a node showed this transaction: its leg is confirming or done. False for a send that was only tried, and once the leg ended or was let go: such a transaction is not believed to have been mined. */
  shown: boolean
}

/**
 * Whether a node showed the transaction of a leg in this phase; a lockup whose refund is due or done was mined, and so was one that ended because a refund took its coins back (the
 * refund spends the lockup and a block holds it). A lockup that ended otherwise, or a send that was given up, was not shown.
 */
const shownBy = (state: LegState): boolean => state.phase === 'confirming' || state.phase === 'done' || state.phase === 'refund-pending' || state.phase === 'refunded' || (state.phase === 'failed' && state.ending === 'lockup-refunded')

const outpointOf = (input: { readonly txid: string, readonly index: number }): string => `${input.txid}:${String(input.index)}`

/** The coins a signed transaction spends, as `<txid>:<index>`, or undefined for bytes that are not one. */
export function signedInputs (raw: Uint8Array): readonly string[] | undefined {
  return readSpendingTransaction(raw)?.inputs.map(outpointOf)
}

/** Whether the signed transaction spends exactly the coins the payment was vetted with (`<txid>:<index>`): the fee and the change were judged on those and no others. */
export function spendsVetted (raw: Uint8Array, vetted: readonly string[]): boolean {
  const spent = signedInputs(raw)
  return spent !== undefined && spent.length === vetted.length && vetted.every((outpoint) => spent.includes(outpoint))
}

/** Why a send that was held stops holding back the coins of a new payment, for the log: its leg reached one of these, and no id or coin is named. */
const letGoWords = (state: LegState): string => state.phase === 'done' ? 'it is done' : state.phase === 'failed' ? `it ended${state.ending === undefined ? '' : ` as ${state.ending}`}` : 'a node shows it'

export function createUnresolvedSends (log: (message: string) => void = (message) => { console.warn(message) }): UnresolvedSends {
  const held = new Map<string, HeldSend>()
  const own = new Map<string, Signed>()
  /** The payment each send belongs to: the one whose step first noted it, kept for good, so that a line about a send names it even when another payment's step notes it again or lets it go. */
  const owners = new Map<string, string>()
  const label = createLabels('send')
  const letGo = (txid: string, why: string): void => { log(paymentLine(owners.get(txid), `${label(txid)} no longer holds back the coins of a new payment: ${why}`)) }
  return {
    track (state, tried, signal) {
      if (state.network !== 'bitcoin' || signal?.aborted === true) return
      const payment = currentPayment()
      if (payment !== undefined && !owners.has(state.txid)) owners.set(state.txid, payment)
      const outpoints = own.get(state.txid)?.outpoints ?? signedInputs(hexToBytes(state.signedHex)) ?? []
      own.set(state.txid, { outpoints, shown: shownBy(state) })
      const open = ((state.phase === 'signed' || state.phase === 'broadcast') && tried) || isUnresolvedSend(state) || isLateArrival(state)
      if (!open) {
        if (held.delete(state.txid)) letGo(state.txid, letGoWords(state))
        return
      }
      if (!held.has(state.txid) && outpoints.length > 0) held.set(state.txid, { txid: state.txid, from: state.from, outpoints, leg: state })
    },
    forget (txid, why) {
      const signed = own.get(txid)
      if (signed !== undefined) signed.shown = false
      if (held.delete(txid) && why !== undefined) letGo(txid, why)
    },
    sends: () => [...held.values()],
    spenderOf (txid, coin) {
      const signed = own.get(txid)
      if (signed === undefined) return 'unknown'
      return signed.shown && signed.outpoints.includes(outpointOf(coin)) ? 'proved' : 'refused'
    },
    label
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
 * The coins of the sends held that a payment from `from` must be built against, by coin (`<txid>:<index>`) to the ids of every send that spends it. A send whose coins are all
 * listed binds the payment to them. One with a coin that is not listed (a node has it, or an address could not be read) is read again by its id before anything is built:
 * shown by a node, it refuses the payment and says so (`arrived`); proved dead by a spender, it is let go; otherwise the payment is refused, for nothing proves it cannot be mined
 * and its coins cannot be spent to replace it. Throws `UnresolvedSendError` and signs nothing.
 */
export async function heldFor (deps: { readonly btc: Pick<BtcPort, 'confirmations' | 'outspend' | 'raw'>, readonly unresolved?: UnresolvedSends }, from: string, coins: readonly Coin[], signal: AbortSignal): Promise<HeldCoins> {
  const held = new Map<string, readonly string[]>()
  const ledger = deps.unresolved
  if (ledger === undefined) return held
  const listed = new Set(coins.map(keyOf))
  for (const send of ledger.sends().filter((each) => each.from === from)) {
    const missing = send.outpoints.filter((outpoint) => !listed.has(outpoint))
    if (missing.length === 0) {
      for (const outpoint of send.outpoints) held.set(outpoint, [...held.get(outpoint) ?? [], send.txid])
      continue
    }
    const fate = await fateOf(deps.btc, ledger, send, missing, signal)
    if (fate === 'dead') { ledger.forget(send.txid, 'a coin it spends was spent by a payment of yours that blocks hold'); continue }
    throw new UnresolvedSendError(fate === 'arrived', fate === 'arrived' ? ARRIVED_REFUSAL : UNREADABLE_REFUSAL)
  }
  return held
}

/** The coins of the sends held, by coin (`<txid>:<index>`) to the id of every send that spends it: two sends can hold one coin. */
export type HeldCoins = ReadonlyMap<string, readonly string[]>

/** The coins a PSBT spends, as `<txid>:<index>`. */
export function psbtInputs (psbt: Uint8Array): readonly string[] {
  const tx = readPsbt(psbt)
  return tx === null ? [] : viewInputsForFee(tx).map((view) => view.outpoint)
}

/** Whether a payment that spends `inputs` (`<txid>:<index>`) spends a coin of every send in `bound`. */
export function spendsEvery (inputs: readonly string[], held: HeldCoins, bound: ReadonlySet<string>): boolean {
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
export async function buildAgainst<C extends Spendable, B> (coins: readonly C[], held: HeldCoins, needed: bigint, build: (pool: readonly C[]) => Promise<B>, inputsOf: (built: B) => readonly string[]): Promise<{ readonly built: B, readonly pool: readonly C[] }> {
  const bound = coins.filter((coin) => held.has(keyOf(coin)))
  if (bound.length === 0) return { built: await build(coins), pool: coins }
  const sends = new Set(bound.flatMap((coin) => held.get(keyOf(coin)) ?? []))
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
  throw new UnresolvedSendError(false, reason)
}
