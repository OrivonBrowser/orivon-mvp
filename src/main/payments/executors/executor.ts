// What runs a leg of a confirmed route. An executor turns one leg into a signed transaction, sends it and reads what became of it.
// Its state is plain data that holds the signed bytes and the transaction id before anything is sent, so a runner that stored the
// state can, after a restart, send the same bytes again and never sign a second time: a second signature takes the next nonce or
// other coins and pays twice.

import type { PreparedLeg } from '../../../payments/facilitator.js'
import type { Leg } from '../../../payments/types.js'

/** The paying site: where the person asked, and the tab that asked, so a signature is asked on that tab and in that site's name. */
export interface Payer {
  /** The site's origin (`https://shop.eth`). */
  readonly origin: string
  /** The web contents of the tab; absent when the tab is gone, and then nothing can be asked. */
  readonly sender?: number
}

const CONFIRMED: unique symbol = Symbol('confirmed leg')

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
  readonly [CONFIRMED]: true
}

/** Called by the code that holds the person's confirmation of a route (the payment sheet, the runner that resumes one), and by nothing that reads a message. */
export function confirmedLeg (input: Omit<ConfirmedLeg, typeof CONFIRMED>): ConfirmedLeg {
  return { ...input, [CONFIRMED]: true }
}

export const isConfirmedLeg = (value: unknown): value is ConfirmedLeg => typeof value === 'object' && value !== null && (value as Record<symbol, unknown>)[CONFIRMED] === true

export type LegPhase = 'signed' | 'broadcast' | 'confirming' | 'done' | 'failed'

/** What a receipt must show for the leg to be done. Amounts are decimal text of base units. */
export interface Expected {
  readonly kind: 'ether' | 'token' | 'bitcoin'
  readonly to: string
  readonly amount: string
  /** The token contract, EIP-55; a token only. */
  readonly token?: string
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
  readonly broadcastAt?: number
  /** Why the leg failed, in Orivon's own words. */
  readonly failure?: string
}

export interface LegExecutor {
  readonly id: string
  /** Every check, then the signature the person confirms on the paying tab. Throws `LegError`; on return the leg is `signed`, with the bytes held and nothing sent. */
  start: (input: ConfirmedLeg, signal: AbortSignal) => Promise<LegState>
  /** One step forward from a held state: sends the same bytes again while they are not known to the network, then reads what became of them. Never signs. */
  advance: (state: LegState, signal: AbortSignal) => Promise<LegState>
  /** Takes back the nonce of a held state at a restart, so a payment started before the next one is mined never shares it. */
  adopt: (state: LegState) => void
}

/**
 * Why a leg did not start. `refused`: a check failed and nothing was asked of the person. `declined`: the person closed the signature
 * sheet. `unavailable`: a node, or the wallet, could not answer; nothing was signed.
 */
export type LegErrorKind = 'refused' | 'declined' | 'unavailable'

export class LegError extends Error {
  override readonly name = 'LegError'
  constructor (readonly kind: LegErrorKind, readonly reason: string) { super(reason) }
}

export const refuse = (reason: string): never => { throw new LegError('refused', reason) }

export const failed = (state: LegState, failure: string): LegState => ({ ...state, phase: 'failed', failure })

/** How long a refusal of bytes the explorer does not know yet is waited out: the node may say "already known" before the explorer has indexed the transaction. */
export const REFUSAL_GRACE_MS = 600_000

export const isAbsorbing = (phase: LegPhase): boolean => phase === 'done' || phase === 'failed'
