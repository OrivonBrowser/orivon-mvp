// How the wallet page's send form reaches the browser's own payments, behind one door that exists before the payments do. The payments side provides it
// (`src/main/payments/own-send.ts`) and this side owns its shape, as `payments-feed.ts` does for the feed, so the wallet never imports the payments.
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { SendAsset } from './send-assets.js'

/** What the sheet of a send shows beyond the amount, as plain data main wrote: the rows of the name and the account, and the cautions. A typed address says it is an address the person typed, above the account row. */
export interface OwnSendFacts {
  readonly rows: readonly ConfirmRow[]
  readonly cautions: readonly string[]
  /** What main made for this one send: its payment carries it to the signature as part of the payer (`own-send-origin.ts`), and the send's entry in the book is found by it. */
  readonly token: string
}

/**
 * How a send's payment ended: paid with the transaction that paid it, or not paid. `unknown` is the wait giving up on a state it could not read, which says nothing of whether the
 * payment went: the payments list shows it.
 */
export type OwnSendEnd = { readonly status: 'paid', readonly txid: string } | { readonly status: 'denied' | 'failed' | 'unknown' }

/** Where a send's payment is now. */
export type OwnSendStatus = { readonly status: 'asking' | 'paying' } | OwnSendEnd

/** Whether a payment's state is an ending of it, which `unknown` is: the wait gave up, though the payment may go on. */
export const isOwnSendEnd = (status: OwnSendStatus): status is OwnSendEnd => status.status !== 'asking' && status.status !== 'paying'

/** The person's press in a tab as it stood when it was taken: whether there was one, which is then spent, and what gives it back when it led to nothing. */
export interface TakenClick { readonly fresh: boolean, readonly giveBack: () => void }

export interface OwnSendCall {
  /** The wallet page's tab, as main knows it: the sheet is drawn on it and the person's click in it is spent. */
  readonly tab: unknown
  readonly asset: SendAsset
  /** The amount in the asset's unit, as typed: `0.5`. */
  readonly amount: string
  /** The recipient's account, in the one spelling of its coin. */
  readonly account: string
  readonly facts: OwnSendFacts
  /**
   * Aborts when the send must go away unconfirmed (its page went): the sheet still asking is taken down and nothing is sent. Words given as the abort's reason are shown to the person
   * on the page's tab; an abort with none says nothing.
   */
  readonly ends: AbortSignal
  /** The click the send answers, taken when the form asked (`takeClick`): what is read before the sheet can outlast a click. Absent, it is taken when the send begins. */
  readonly click?: TakenClick
}

/**
 * `invalid`: the amount or the account is no payment the browser reads; `busy`: the tab has a payment on screen; `denied`: the person's click was not seen in the tab; `closed`: the tab
 * left the wallet page, or the send was ended, before its sheet was shown; `unavailable`: nothing can start a payment now.
 */
export type OwnSendRefusal = 'invalid' | 'busy' | 'denied' | 'closed' | 'unavailable'

export type OwnSendBegan =
  | {
      readonly ok: true
      readonly id: string
      readonly ended: Promise<OwnSendEnd>
      /**
       * Takes the send down with `words` shown to the person, when the sheet has not seen the person's Confirm: true when it was taken down, false when a Pay is under way, the payment is
       * being paid or it ended (nothing changes then). One step, so the answer says what happened to the send, and a payment the person confirmed is never called one that was not.
       */
      readonly expire: (words: string) => boolean
      /** Whether the tab committed another document (a reload of the wallet page included) or no longer shows the wallet page: read when the payment ended, it tells a sheet closed by the tab going elsewhere from one the person closed. */
      readonly left: () => boolean
    }
  | { readonly ok: false, readonly reason: OwnSendRefusal }

export interface OwnSends {
  /** Starts the payment of the send and answers with its id once the gate let it in. `ended` settles once, and never rejects, when the payment ends in any way. */
  readonly begin: (call: OwnSendCall) => Promise<OwnSendBegan>
  /** Reads and spends the person's click in `tab` now: handed to `begin` as `click`, or given back. */
  readonly takeClick: (tab: unknown) => TakenClick
  /** Where the payment `id` is; an id nobody issued reads as one that was denied. */
  readonly status: (id: string) => Promise<OwnSendStatus>
  /**
   * The chain id the browser's Ethereum answers on now, read as the direct transfer reads it for a send, or null when it cannot be read. A route exists only on that chain, so the form
   * offers the Ethereum assets on it and no other.
   */
  readonly ethereumChain: () => Promise<number | null>
}

let current: OwnSends | undefined

/** Told once the payments exist; a second provision replaces the first. */
export function provideOwnSends (door: OwnSends): void {
  current = door
}

/** The door once the payments provided it; undefined before. */
export const ownSends = (): OwnSends | undefined => current
