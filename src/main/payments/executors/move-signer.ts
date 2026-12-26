// How a move of money becomes a signed transaction, whatever coin it is of. The installed Crypto of the coin says what the transaction is and what it costs; the browser gives it the place in line of the
// paying address, or the coins of every earlier send that may still be mined, and has the wallet ask the person and the Account. Nothing here reads a byte of a coin. An address with a line is held for the
// whole turn: the place is read inside it, the transaction is asked for its place again before the Account is, and only then is the place taken. A coin with no line is built against the sends no node shows,
// so that at most one of them and the new payment can be mined.
import type { CryptoOperation } from '../../../wallet/crypto.js'
import type { Answer, Built, CryptoMoney, Move, Refused } from '../../wallet/crypto-money.js'
import type { PayingSource } from '../../wallet/paying-source.js'
import { isShown } from './chain-port.js'
import type { CryptoPort, MoneyFor } from './crypto-port.js'
import type { Payer } from './executor.js'
import { FeeNotCovered, FeeOutOfBounds, LegError, refuse, UnresolvedSendError } from './executor.js'
import type { PlaceLedger } from './place-ledger.js'
import { ARRIVED_REFUSAL, NOT_REPLACING_REFUSAL, TAKEN_REFUSAL, UNRESOLVED_REFUSAL } from './unresolved-sends.js'
import type { HeldSend, UnresolvedSends } from './unresolved-sends.js'

/** A transaction the Account signed: its bytes, and how the Crypto that finished it calls it and what it spends. */
export interface SignedTransaction {
  readonly raw: Uint8Array
  readonly txid: string
  readonly spends?: readonly string[]
}

/** The address a payment is made from, for the tab or page that pays. Throws `LegError` when the wallet gives none. */
export type SourceFor = (code: string, payer: Payer, signal: AbortSignal) => Promise<PayingSource>
/** Has the wallet show the operation to the person and the Account sign it. Throws `LegError`. */
export type SignOperation = (code: string, operation: CryptoOperation, payer: Payer, signal: AbortSignal) => Promise<SignedTransaction>

export interface MoveSignerDeps {
  readonly money: MoneyFor
  readonly sign: SignOperation
  readonly places: PlaceLedger
  readonly unresolved: UnresolvedSends
  /** What became of an earlier send, read now (`CryptoPort.fate`). */
  readonly fate: CryptoPort['fate']
}

/** What is signed, for whom and from where. */
export interface MoveOrder {
  readonly code: string
  readonly move: Move
  readonly source: PayingSource
  readonly payer: Payer
  /** The most the network may ask for it: a move that would cost more is not signed. Left out, the Crypto's own bounds are all there is. */
  readonly most?: bigint
  /** Asked once the signature is made: throws when it came too late to be used, and then the place is not taken. */
  readonly inTime?: () => void
}

/** The line an order takes a place in: its chain, and its name in the ledger. */
export interface Line {
  readonly chainId: number
  readonly key: string
}

/** The lowest place free for the next signature of a sequence that holds one turn of the ledger: each signature moves it past the place it took. */
export interface Turn { floor: number }

/** The words of the refusal for a step whose network fee rose past the margin its payment was planned with. */
export const FEE_RISEN_WORDS = 'the network now asks more for a step than this payment was planned with'

const unanswered = (words: string): never => { throw new LegError('unavailable', words) }

export function checkCancelled (signal: AbortSignal): void {
  if (signal.aborted) unanswered('the payment was cancelled before it was signed')
}

/** The Crypto's refusal as a leg ends or waits on it. The reasons of the fee and of what the address holds are Orivon's own; for any other the Crypto's words are kept, under its name. */
export function refusedMove (refused: Refused, by: CryptoMoney['by']): never {
  switch (refused.reason) {
    case 'fee-short': throw new FeeNotCovered('fee')
    case 'input-short': throw new FeeNotCovered('input')
    case 'fee-unreadable': throw new FeeOutOfBounds('unreadable')
    case 'fee-too-high': throw new FeeOutOfBounds('too-high')
    case 'held': throw new UnresolvedSendError(false, UNRESOLVED_REFUSAL)
    default: return refuse(refused.words === undefined ? `${by.name} refused to make this payment and gave no reason` : `${by.name}: ${refused.words}`)
  }
}

/** The answer of the Crypto, or an error that says nothing of the money: a silence, or an answer that is not one, is never a refusal. */
export const answered = <T>(answer: Answer<T>): T => answer.ok ? answer.value : unanswered('the coin\'s Crypto did not answer, or a network it reads did not')

/** The Crypto of the coin of a payment, made for the paying site. */
export const moneyOf = (money: MoneyFor, code: string, payer: Payer, signal: AbortSignal): CryptoMoney => money(code, payer.origin, signal) ?? unanswered('no Crypto of this coin is on')

/** The operation a payment is signed by: the signature of a transaction, and nothing else a wallet answers. `fee` is the most it may cost, as the Crypto states it. */
function transactionOf (built: Built, by: CryptoMoney['by']): { readonly operation: CryptoOperation, readonly fee?: bigint } {
  if (!built.ok) return refusedMove(built, by)
  return built.operation.name === 'signTransaction' ? built : refuse(`${by.name} built something other than a transaction to sign`)
}

/**
 * What moves cost now. Asked before a turn is waited for, so that a fee that cannot be read or is above what Orivon pays, and a network that is not the move's, end the payment at once.
 */
export async function costOf (money: CryptoMoney, moves: readonly Move[], source: PayingSource): Promise<{ readonly fee: bigint, readonly reserve: bigint }> {
  const cost = answered(await money.cost(moves))
  return cost.ok ? cost : refusedMove(cost, money.by)
}

/** Refuses a transaction that costs more than its order may, by the `fee` the Crypto stated of it or, when it stated none, by what it says the move costs now. */
async function heldToMost (money: CryptoMoney, { move, source, most }: MoveOrder, fee: bigint | undefined): Promise<void> {
  if (most !== undefined && (fee ?? (await costOf(money, [move], source)).reserve) > most) throw new FeeOutOfBounds('too-high', FEE_RISEN_WORDS)
}

/** Signs one move at the turn of its line, which the caller holds. */
export async function signInLine (deps: MoveSignerDeps, order: MoveOrder, line: Line, turn: Turn, signal: AbortSignal): Promise<SignedTransaction & { readonly place: number }> {
  checkCancelled(signal)
  const { code, source, payer } = order
  const money = moneyOf(deps.money, code, payer, signal)
  const wire = `eip155:${String(line.chainId)}`
  // Asked of the move's own chain: a transaction that names none stands on the first network of its coin.
  const next = answered(await money.place({ name: 'signTransaction', args: [{ chainId: line.chainId }] }, source))
  if (next?.key !== wire) return refuse('the wallet is not on the network of this payment')
  if (next.next === undefined) return unanswered('the coin\'s Crypto did not answer, or a network it reads did not')
  const place = deps.places.free(line.key, Math.max(next.next, turn.floor))
  const { operation, fee } = transactionOf(answered(await money.build(order.move, source, { place, spent: [], receive: source.receive, key: source.key })), money.by)
  await heldToMost(money, order, fee)
  const taken = answered(await money.place(operation, source))
  if (taken?.key !== wire || taken.given !== place) return refuse('the transaction does not take the place in line it was given')
  checkCancelled(signal)
  const signed = await deps.sign(code, operation, payer, signal)
  order.inTime?.()
  deps.places.take(line.key, place)
  turn.floor = deps.places.free(line.key, place + 1)
  return { ...signed, place }
}

/** Whether the coins `spends` names hold one of every send in `held`: two transactions that spend one coin are never both mined. */
const replacesEvery = (held: readonly HeldSend[], spends: readonly string[]): boolean => held.every((send) => send.outpoints.some((outpoint) => spends.includes(outpoint)))

/**
 * Signs one move of a coin with no line, built against every send from the address that may still be mined. When the Crypto cannot build it for one of them, each is looked at once: one a node shows ends
 * the payment, since it goes on and its coins are not free; the ones proved dead are let go and the payment is asked for once more; anything else, silence included, proves nothing and ends the payment.
 */
export async function signOverCoins (deps: MoveSignerDeps, order: MoveOrder, signal: AbortSignal): Promise<SignedTransaction> {
  const { code, source, payer } = order
  const money = moneyOf(deps.money, code, payer, signal)
  const mayStill = (): readonly HeldSend[] => deps.unresolved.sends().filter((send) => send.from === source.address)
  const build = async (held: readonly HeldSend[]): Promise<Built> => {
    checkCancelled(signal)
    return answered(await money.build(order.move, source, { place: null, spent: [...new Set(held.flatMap((send) => send.outpoints))], receive: source.receive, key: source.key }))
  }
  // A send whose coins nobody named (a record of a version that did not keep them) cannot be built over: it is looked at like one the Crypto cannot build over.
  const over = async (sends: readonly HeldSend[]): Promise<Built | undefined> => sends.some((send) => send.outpoints.length === 0) ? undefined : await build(sends)
  // Read with the sends: a signature made after this and over the same coins is caught once ours is made.
  const since = deps.unresolved.mark()
  let held = mayStill()
  let built = await over(held)
  if (built === undefined || (!built.ok && built.reason === 'held')) {
    let freed = false
    for (const send of held) {
      const seen = await deps.fate(send.leg, signal)
      if (seen !== undefined && isShown(seen)) throw new UnresolvedSendError(true, ARRIVED_REFUSAL)
      if (seen?.state !== 'replaced') continue
      deps.unresolved.forget(send.txid, 'a coin it spends was spent by a payment of yours that blocks hold')
      freed = true
    }
    if (freed) {
      held = mayStill()
      built = await over(held)
    }
  }
  if (built === undefined) throw new UnresolvedSendError(false, UNRESOLVED_REFUSAL)
  const { operation, fee } = transactionOf(built, money.by)
  await heldToMost(money, order, fee)
  checkCancelled(signal)
  const signed = await deps.sign(code, operation, payer, signal)
  if (!replacesEvery(held, signed.spends ?? [])) throw new UnresolvedSendError(false, NOT_REPLACING_REFUSAL)
  order.inTime?.()
  if (!deps.unresolved.claim(source.address, signed.txid, signed.spends ?? [], since, held)) throw new UnresolvedSendError(false, TAKEN_REFUSAL)
  return signed
}
