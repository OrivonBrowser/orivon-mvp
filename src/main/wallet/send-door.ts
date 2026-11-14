// How the wallet page's send form reaches the browser's own payments, behind one door that exists before the payments do. The payments side provides it
// (`src/main/payments/own-send.ts`) and this side owns its shape, as `payments-feed.ts` does for the feed, so the wallet never imports the payments.
import type { ConfirmRow } from '../shell/confirm-sheet/confirm-spec.js'
import type { SendAsset } from './send-assets.js'

/** What the sheet of a send shows beyond the amount, as plain data main wrote: the rows of the name and the account, and the cautions. A typed address has the account row alone. */
export interface OwnSendFacts {
  readonly rows: readonly ConfirmRow[]
  readonly cautions: readonly string[]
}

/**
 * How a send's payment ended: paid with the transaction that paid it, or not paid. `unknown` is the wait giving up on a state it could not read, which says nothing of whether the
 * payment went: the payments list shows it.
 */
export type OwnSendEnd = { readonly status: 'paid', readonly txid: string } | { readonly status: 'denied' | 'failed' | 'unknown' }

/** Where a send's payment is now. */
export type OwnSendStatus = { readonly status: 'asking' | 'paying' } | OwnSendEnd

export interface OwnSendCall {
  /** The wallet page's tab, as main knows it: the sheet is drawn on it and the person's click in it is spent. */
  readonly tab: unknown
  readonly asset: SendAsset
  /** The amount in the asset's unit, as typed: `0.5`. */
  readonly amount: string
  /** The recipient's account, in the one spelling of its coin. */
  readonly account: string
  readonly facts: OwnSendFacts
  /** Aborts when the send must go away unconfirmed (its lookup ran out, its page went): the sheet is taken down and nothing is sent. */
  readonly ends: AbortSignal
}

/** `invalid`: the amount or the account is no payment the browser reads; `busy`: the tab has a payment on screen; `denied`: the person's click was not seen in the tab or the page left; `unavailable`: nothing can start a payment now. */
export type OwnSendRefusal = 'invalid' | 'busy' | 'denied' | 'unavailable'

export type OwnSendBegan =
  | { readonly ok: true, readonly id: string, readonly ended: Promise<OwnSendEnd> }
  | { readonly ok: false, readonly reason: OwnSendRefusal }

export interface OwnSends {
  /** Starts the payment of the send and answers with its id once the gate let it in. `ended` settles once, and never rejects, when the payment ends in any way. */
  readonly begin: (call: OwnSendCall) => Promise<OwnSendBegan>
  /** Where the payment `id` is; an id nobody issued reads as one that was denied. */
  readonly status: (id: string) => Promise<OwnSendStatus>
}

let current: OwnSends | undefined

/** Told once the payments exist; a second provision replaces the first. */
export function provideOwnSends (door: OwnSends): void {
  current = door
}

/** The door once the payments provided it; undefined before. */
export const ownSends = (): OwnSends | undefined => current
