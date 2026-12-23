// What the one sender asks of the coin of a leg: to send bytes that are signed and held, and what became of them. The sender (`chain-transfer.ts`) names no coin: what differs between two coins is
// here, in what a port answers and in whether a leg took a numbered place in the line of its address.
import { codeOfLeg } from '../leg-names.js'
import type { LegState } from './executor.js'
import { PortError } from './ports.js'

/**
 * What a send came to. `refused`: a node read the bytes and said no to them, which does not say they never left. `unknown`: anything that may have taken them, and a send nobody answered: the bytes
 * may be in a pool, so it is never read as not sent. `unsent`: the browser itself knows the bytes were handed to nobody; it is never what a node or a Crypto says of them.
 */
export type SendAnswer = 'sent' | 'refused' | 'unknown' | 'unsent'

/** A transaction the person signed for a payment, as the browser is to send it. */
export interface SignedOut {
  /** The standard code of its coin. */
  readonly code: string
  /** Its bytes, in lower-case hex. */
  readonly raw: string
  /** The asset a plain transfer moves, which may say the network it goes to; left out for any other transaction. */
  readonly asset?: string
  /** The origin of the site the payment is for. */
  readonly payer: string
}

/** The browser's own sending: hands the bytes to one node, once, whatever they are for. It never signs, never changes them and never throws. */
export type SendSigned = (transaction: SignedOut, signal: AbortSignal) => Promise<SendAnswer>

/** The transaction a leg holds, as the browser is to send it. */
export const signedOut = (state: LegState): SignedOut => ({ code: codeOfLeg(state), raw: state.signedHex, payer: state.payer, ...(state.move === undefined ? {} : { asset: state.move.asset }) })

/** What became of a transaction. A read that failed is no answer at all (`ChainPort.look`). */
export interface Seen {
  /**
   * `none`: no node shows it. `known`: a node has it and no block does. `mined`: a block has it and it did what the leg says. `failed`: a block has it and it did not. `replaced`: another transaction
   * took what it needs, so it cannot be mined; for a leg with a place that is only the count of its address, which the sender never ends a leg on.
   */
  readonly state: 'none' | 'known' | 'mined' | 'failed' | 'replaced'
  /** The node that answered checked it. A coin whose nodes prove nothing says so with `false`. */
  readonly proven: boolean
  /** On a transaction in a block whose answer no node checked: how many blocks lie on it, as the coin's Crypto says beside reads that a node proved. */
  readonly buried?: number
  /** Why it `failed`, in words of the browser's own. */
  readonly failure?: string
  /** What the coin's Crypto says of why it `failed`, with the name its words are shown under; never put in place of the browser's own. */
  readonly said?: { readonly by: string, readonly words: string }
}

const FAILED_SEND = { rejected: 'refused', unknown: 'unknown', unavailable: 'unsent' } as const

/** The answer a failed send is. A node's port says its failures as `PortError`, so any other error was thrown before a node was reached. */
export const sendFailure = (error: unknown): SendAnswer => error instanceof PortError ? FAILED_SEND[error.kind] : 'unsent'

export interface ChainPort {
  /** Hands the bytes the leg holds to one node, once. It never signs and never changes them. */
  readonly send: (state: LegState, signal: AbortSignal) => Promise<SendAnswer>
  /** One look at what became of the leg's transaction; undefined when that cannot be read. */
  readonly look: (state: LegState, signal: AbortSignal) => Promise<Seen | undefined>
  /** The next free place in the line of the leg's address, as the chain has it; undefined when it cannot be read, or the coin has no line. */
  readonly next: (state: LegState, signal: AbortSignal) => Promise<number | undefined>
}

/** Whether a node shows the transaction: in a pool or in a block, whatever it did there. */
export const isShown = (seen: Seen): boolean => seen.state === 'known' || seen.state === 'mined' || seen.state === 'failed'
