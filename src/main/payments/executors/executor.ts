// What runs a leg of a confirmed route. An executor turns one leg into a signed transaction, sends it and reads what became of it.
// Its state is plain data that holds the signed bytes and the transaction id before anything is sent, so a runner that stored the
// state can, after a restart, send the same bytes again and never sign a second time: a second signature takes the next nonce or
// other coins and pays twice.

import type { PreparedLeg } from '../../../payments/facilitator.js'
import { MAX_BTC_FEE_RATE, MAX_ETH_FEE_PER_GAS } from '../../../payments/fees.js'
import type { Leg } from '../../../payments/types.js'

/** The paying site: where the person asked, and the tab that asked, so a signature is asked on that tab and in that site's name. */
export interface Payer {
  /** The site's origin (`https://shop.eth`). */
  readonly origin: string
  /** The web contents of the tab; absent when the tab is gone, and then nothing is asked on a tab. */
  readonly sender?: number
  /** Set by the runner for a signature that has no tab to ask on (the paying tab closed, or a resume at the next launch): the sheet is asked over the wallet's activity page and names "A payment in progress". */
  readonly background?: true
}

const CONFIRMED: unique symbol = Symbol('confirmed leg')

/**
 * A transaction a leg sends before the one it hands back to the runner held: an allowance a swap needs, or an earlier step of an installed facilitator, which is an
 * allowance of the token it takes in or, when Ether goes in, a call that moves none.
 * It is on its way to the network when the leg is still unsigned, so a leg that ends after it is not one that sent nothing.
 */
export const SENT_STEPS = ['allowance', 'step'] as const
export type SentStep = (typeof SENT_STEPS)[number]

/**
 * An earlier transaction of a leg, sent and not yet shown in a block: the nonce it holds on the paying address, kept with the leg's record so that a launch that
 * finds the leg ended holds the address for it again. `sentAt` is the wall-clock time of the send.
 */
export interface PendingStep {
  readonly chainId: number
  readonly from: string
  readonly nonce: number
  readonly txid: string
  readonly sentAt: number
}

/**
 * A leg the person confirmed, as main hands it to an executor: the leg as quoted and checked, the facilitator's final answer, where it
 * goes and who pays. Only `confirmedLeg` makes one, and the mark it carries is a symbol, which no message, file or JSON can carry, so
 * an object shaped like one that came from anywhere else is refused.
 */
export interface ConfirmedLeg {
  readonly leg: Leg
  readonly prepared: PreparedLeg
  readonly destination: string
  readonly payer: Payer
  /**
   * Told `true` while the leg waits for an earlier payment from its address to go through and `false` when it stops, so the runner words the leg's state meanwhile.
   * `holder` is the id of the transaction that holds the address, when the ledger knows it, so the words can name the payment.
   */
  readonly waiting?: (waiting: boolean, holder?: string) => void
  /**
   * Told what the leg has sent ahead of the one it returns, `undefined` when nothing: before each such send (a quit or a crash inside a send whose outcome is not
   * known leaves the record), and again when the network refused it. `pending` is the transaction of that send until a block shows it, and is absent after.
   * False when the record could not be kept; the leg then sends nothing. `reportSent` makes the calls.
   */
  readonly sent?: (step: SentStep | undefined, pending?: PendingStep) => boolean
  readonly [CONFIRMED]: true
}

/** Called by the code that holds the person's confirmation of a route (the payment sheet, the runner that resumes one), and by nothing that reads a message. */
export function confirmedLeg (input: Omit<ConfirmedLeg, typeof CONFIRMED>): ConfirmedLeg {
  return { ...input, [CONFIRMED]: true }
}

export const isConfirmedLeg = (value: unknown): value is ConfirmedLeg => typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[CONFIRMED] === true

/** What a leg tells the runner of the transactions it sends ahead of its own, kept as the leg goes (`ConfirmedLeg.sent`). */
export interface SentReport {
  /** Before a send. False when the record could not be kept: the record is as it was, and nothing is sent. */
  announce: (step: SentStep, pending: PendingStep) => boolean
  /** The network took the send, or its outcome is not known: the record keeps it. */
  went: (step: SentStep) => void
  /** The network did not take the send that was announced: the record says again what went out before it. */
  refused: () => void
  /** A block shows the transaction: the record keeps that it was sent, and no longer that it is not in a block. */
  mined: () => void
}

export function reportSent (sent: ConfirmedLeg['sent']): SentReport {
  let before: SentStep | undefined
  const back = (): void => { sent?.(before) }
  return {
    announce: (step, pending) => {
      if (sent === undefined || sent(step, pending)) return true
      back()
      return false
    },
    went: (step) => { before = step },
    refused: back,
    mined: back
  }
}

/** `refund-pending`: funds are locked and come back only by the person's own refund signature (`LegExecutor.refund`). `refunded`: they came back. */
export type LegPhase = 'signed' | 'broadcast' | 'confirming' | 'done' | 'failed' | 'refund-pending' | 'refunded'

/** What a receipt must show for the leg to be done. Amounts are decimal text of base units. */
export interface Expected {
  readonly kind: 'ether' | 'token' | 'bitcoin'
  readonly to: string
  readonly amount: string
  /** The token contract, EIP-55; a token only. */
  readonly token?: string
  /** A leg whose payout a service may name: the contracts the quote named, EIP-55; only a Transfer sent by one of them counts. */
  readonly senders?: readonly string[]
}

/** Where a leg is. Plain data: JSON can store it, and nothing in it is a word a service said. */
export interface LegState {
  readonly executor: string
  readonly phase: LegPhase
  readonly network: 'ethereum' | 'bitcoin'
  /** The origin of the paying site: every read of the leg is made on its behalf, after a restart as before it. */
  readonly payer: string
  /** The chain the Ethereum transaction is for. */
  readonly chainId?: number
  /** The paying address, which the nonce belongs to. */
  readonly from: string
  readonly nonce?: number
  /** The signed transaction, hex; held before anything is sent. */
  readonly signedHex: string
  /** The transaction id, from the signed bytes; `0x` and 64 digits for Ethereum, 64 digits for Bitcoin. */
  readonly txid: string
  readonly expected: Expected
  readonly signedAt: number
  /** The last send of these bytes that was tried or taken, whatever it answered: the grace a node needs to show a transaction counts from here (`sentLately`). */
  readonly broadcastAt?: number
  /** The last time a read found the transaction in the mempool or in a block; the three days a Bitcoin node may stay without it count from the later of this and `broadcastAt`. */
  readonly seenAt?: number
  /** Why the leg failed, in Orivon's own words. */
  readonly failure?: string
  /** What the leg delivered to its destination once `done`, in base units of its `to` asset: what a later leg is quoted against, never the quote. */
  readonly delivered?: string
  /** How far the network's confirmations are, for the line "waiting for 2 of 3 confirmations". */
  readonly confirmations?: { readonly have: number, readonly need: number }
  /** The block after which the leg's lock can be taken back, when it has one. */
  readonly refundAfterBlock?: number
  /** A swap's refund once the person signed it, hex, held until a block has it so that it is sent again and never signed twice. */
  readonly refundHex?: string
  /** The preimage of a Lightning payment, 64 hex digits, once the leg is `done`: the proof the invoice was paid, whose sha256 is the payment hash of the invoice. */
  readonly preimage?: string
  /** A payout a service named that ended the leg, as `<txid>:<position of its Transfer in the receipt>`: no other leg is ended by it. */
  readonly payout?: string
}

export interface LegExecutor {
  readonly id: string
  /** Every check, then the signature the person confirms on the paying tab. Throws `LegError`; on return the leg is `signed`, with the bytes held and nothing sent. */
  start: (input: ConfirmedLeg, signal: AbortSignal) => Promise<LegState>
  /** One step forward from a held state: sends the same bytes again while they are not known to the network, then reads what became of them. Never signs. */
  advance: (state: LegState, signal: AbortSignal) => Promise<LegState>
  /** Takes back the nonce of a held state at a restart, so a payment started before the next one is mined never shares it, and holds its address again while the leg is signed or sent and not in a block (`ethereum-holds.ts`). */
  adopt: (state: LegState) => void
  /**
   * Takes up, at a restart, an earlier transaction of a leg that the leg's record says was sent and not shown in a block (`PendingStep`), the leg itself having ended:
   * its nonce is taken back and its address held until a block has the nonce or the network has dropped the transaction. `payer` is the origin the reads are made for.
   */
  adoptStep?: (step: PendingStep, payer: string) => void
  /**
   * The runner ended a leg it holds without a step of this executor's (its state could not be saved, or a step refused it): whatever the executor kept
   * in memory because the leg was signed and unsent is let go, so the address is not held for a leg that will never be sent.
   */
  release?: (state: LegState) => void
  /**
   * For a leg `signed` and not yet sent, whether the network has the bytes. Returns the leg `failed`, what it reserved given back, when the network does not
   * know them; the state as it is when the network does (or the bytes were sent); undefined when that cannot be read, and inside the grace a node needs to show
   * a pending transaction. The runner asks before the first send of a payment the site no longer accepts, so an executor that holds bytes to send has one;
   * a time of its own after which it will not send does not replace it.
   */
  abandon?: (state: LegState, signal: AbortSignal) => Promise<LegState | undefined>
  /**
   * Only on an executor whose leg can lock funds (a swap): the refund signature of a leg in `refund-pending`, asked of the person on `payer`.
   * Returns the leg `refunded`, or throws `LegError` `declined` or `cancelled`, which leaves it as it was. The runner calls it from
   * `refund-pending` and nowhere else; it never starts the leg's forward step again.
   */
  refund?: (state: LegState, payer: Payer, signal: AbortSignal) => Promise<LegState>
}

/**
 * Why a leg did not start. `refused`: a check failed and nothing was asked of the person. `declined`: the person said no on the signature
 * sheet. `cancelled`: the sheet closed with no answer (its tab left, or no window was there to show it). `unavailable`: a node, or the
 * wallet, could not answer; nothing was signed.
 */
export type LegErrorKind = 'refused' | 'declined' | 'cancelled' | 'unavailable'

export class LegError extends Error {
  override readonly name = 'LegError'
  constructor (readonly kind: LegErrorKind, readonly reason: string) { super(reason) }
}

/** Why a payment waits for an address that another payment has not finished with (signed and held, sent and not in a block, or still being made), in Orivon's own words. */
export const HELD_UNSENT_WORDS = 'an earlier payment from this address had not gone through yet'

/**
 * A payment could not begin because an earlier one from its address had still not gone through after the longest the ledger waits for it, whether that one was
 * held signed and unsent, sent and not in a block, or its turn was still under way: nothing of this leg was signed. The runner ends a first leg with its own
 * reason, keeps its record and logs why, and parks a later one, so the person is told why and not that the network failed.
 */
export class AddressHeldError extends LegError {
  /** `holder` is the id of the transaction whose hold was waited for, when the ledger knew it. */
  constructor (readonly holder?: string) { super('unavailable', HELD_UNSENT_WORDS) }
}

/**
 * A refund only the Account its swap was made with can sign, asked while another Account is main: nothing was asked of the person and nothing is
 * lost, and the refund waits until that Account is main again. `account` is the name that Account had when the swap was made; absent for a swap kept without one.
 */
export class RefundAccountError extends LegError {
  constructor (readonly account?: string) { super('unavailable', 'the Account this swap was made with is not the main Bitcoin Account') }
}

export const refuse = (reason: string): never => { throw new LegError('refused', reason) }

/** The words of the refusal for an address that holds less than a leg and its network fee need. */
export const FEE_NOT_COVERED_WORDS = 'the paying address does not hold enough for this payment and its network fee'

/** The words of the refusal for an address that holds less of the asset a leg pays than the leg needs. */
export const INPUT_SHORT_WORDS = 'the paying address does not hold enough of what this payment pays'

/** What a paying address lacks: `fee`, the coin the network fee is paid in (or the coins of a Bitcoin leg, which pay their own fee); `input`, the asset the leg itself pays. */
export type FeeShort = 'fee' | 'input'

/**
 * The refusal, before any transaction of the leg, for what the paying address holds being less than the leg and its network fee need at what will be signed. The runner
 * ends the leg with its own stop reason for it and logs these words, so the person is told that, and not that "a check failed"; for a leg after the first it waits, and
 * `short` says whether the person must add the coin of the fee or the asset the leg pays.
 */
export class FeeNotCovered extends LegError {
  constructor (readonly short: FeeShort = 'fee') { super('refused', short === 'input' ? INPUT_SHORT_WORDS : FEE_NOT_COVERED_WORDS) }
}

export const refuseFee = (short: FeeShort = 'fee'): never => { throw new FeeNotCovered(short) }

/** The words of the refusal for a network fee the executor could not read. */
export const FEE_UNREADABLE_WORDS = 'the network fee could not be read'
/** The words of the refusal for a network fee above the most Orivon pays. */
export const FEE_TOO_HIGH_WORDS = 'the network asks a fee above what Orivon pays'

/**
 * The refusal, before any transaction of the leg, for a network fee that could not be read (`unreadable`) or that is above the bound Orivon pays (`too-high`). The runner
 * ends a first leg for it as for any check that failed, and waits with a later leg, whose earlier legs have moved the funds, so the person can try again or wait for the fee to fall.
 */
export class FeeOutOfBounds extends LegError {
  constructor (readonly problem: 'unreadable' | 'too-high', words?: string) { super('refused', words ?? (problem === 'unreadable' ? FEE_UNREADABLE_WORDS : FEE_TOO_HIGH_WORDS)) }
}

/** Refuses a fee read that `ethFeesInBounds` or `btcRateInBounds` did not pass: above the bound it was read and is too high, in any other case it could not be read. */
export function refuseFeeBounds (read: { readonly maxFeePerGas?: unknown } | number | null | undefined, words?: string): never {
  const high = typeof read === 'number' ? read > MAX_BTC_FEE_RATE : typeof read === 'object' && read !== null && typeof read.maxFeePerGas === 'bigint' && read.maxFeePerGas > MAX_ETH_FEE_PER_GAS
  throw new FeeOutOfBounds(high ? 'too-high' : 'unreadable', words)
}

export const failed = (state: LegState, failure: string): LegState => ({ ...state, phase: 'failed', failure })

/** A state with no `delivered`: a deposit that is done delivered nothing to the leg's destination, and what it carried is the coins paid in. */
export function undelivered<T extends LegState> (state: T): T {
  const { delivered: _paidIn, ...rest } = state
  return rest as T
}

/** Why a leg is given up before its first send, for the leg's own record. */
export const NOT_SENT_FAILURE = 'the site stopped accepting the payment before it was sent'

/** Why a leg is ended on the person's word while it waited behind a nonce no transaction was known at: it was sent, and may still be mined. */
export const GIVEN_UP_FAILURE = 'the payment was given up on while it waited behind a missing transaction; it may still be mined'

/** Why a deposit is given up before it was sent when the allowance ahead of it is already in the network's hands: that transaction was sent. */
export const ALLOWANCE_SENT_FAILURE = 'the site stopped accepting the payment before the deposit was sent; its allowance was sent'

/** How long a refusal of bytes the explorer does not know yet is waited out: the node may say "already known" before the explorer has indexed the transaction. */
export const REFUSAL_GRACE_MS = 600_000

/**
 * What an executor measures the grace on. The saved file carries wall-clock times, and a wall clock can be stepped (a clock set by hand or by a time
 * service) by more than the grace between a send and the step that judges it, so this process also reads a monotonic clock that cannot: when the executor
 * began, and for each leg when a send was last tried in this process. A grace is over only when both clocks say so.
 */
export interface Graces {
  readonly now: () => number
  /** The wall-clock time the executor began. */
  readonly startedAt: number
  readonly monotonic: () => number
  readonly startedMono: number
  /** The monotonic time of the last send tried in this process, by transaction id. An entry stays for the life of the process, because dropping one would turn a leg that may be live back into one never sent; it holds only the ids of transactions the person signed, a number each. */
  readonly sends: Map<string, number>
}

export function createGraces (now: () => number, monotonic: () => number): Graces {
  return { now, startedAt: now(), monotonic, startedMono: monotonic(), sends: new Map() }
}

/** The leg with the time of a send of its bytes that was tried or taken, kept in the file (`broadcastAt`) and, for this process, on the monotonic clock. */
export function stampSend<T extends LegState> (graces: Graces, state: T): T {
  graces.sends.set(state.txid, graces.monotonic())
  return { ...state, broadcastAt: graces.now() }
}

/**
 * Whether a send of this leg may have been made lately enough that the network may still be about to show it. A send that timed out can have been taken,
 * a node that lags says it does not know the bytes it was just sent, and a quit or a crash cuts a send off before its stamp is saved: inside the grace after
 * the last send recorded (`broadcastAt`), or after signing when none is, and after the executor began, a leg is waited on, never ended as refused, dropped
 * or never sent. The grace is over only when the wall clock and the monotonic clock agree that it is (`Graces`), so a clock stepped forward ends none early;
 * one stepped back only makes the wait longer.
 */
export function sentLately (state: LegState, graces: Graces): boolean {
  return withinGrace(state.broadcastAt ?? state.signedAt, state.txid, graces)
}

/** Whether the grace after a send of `txid` made at wall-clock time `at` is still running, on both clocks (`sentLately`). */
export function withinGrace (at: number, txid: string, graces: Graces): boolean {
  const wall = graces.now() - Math.max(at, graces.startedAt) <= REFUSAL_GRACE_MS
  const monotonic = graces.monotonic() - Math.max(graces.sends.get(txid) ?? Number.NEGATIVE_INFINITY, graces.startedMono) <= REFUSAL_GRACE_MS
  return wall || monotonic
}

/** Whether a send of this leg was recorded: kept in the file, or tried in this process before the file was written. A leg for which none was is a leg that never left. */
export const sendRecorded = (state: LegState, graces: Graces): boolean => state.broadcastAt !== undefined || state.seenAt !== undefined || graces.sends.has(state.txid)

export const isAbsorbing = (phase: LegPhase): boolean => phase === 'done' || phase === 'failed'
