// What the payment sheet is to the code that asks for a payment: one call that shows the person the routes for an ask and settles when the
// sheet is closed. The sheet itself (routes ranked, legs, the person's rules) lives behind it. Types only.

import type { PaymentReceipt } from '../../contracts/index.js'
import type { PaymentAsk } from '../../payments/types.js'
import type { OwnSendFacts } from '../wallet/send-door.js'
import type { PayOffer } from './pay-offer.js'

export interface PaymentSheetInput {
  /** The origin of the page that asked, read by the browser from the frame. */
  readonly origin: string
  /** The tab's WebContents, opaque here: the sheet is drawn on it and goes with it. */
  readonly tab: unknown
  /** Everything the page asked for, read: the amount, each way to be paid with its checked address and invoice, the reference and the deadline. */
  readonly offer: PayOffer
  /** What planning reads of it. */
  readonly ask: PaymentAsk
  /** The page's files came from a server over plain HTTP with nothing checking them (or that could not be told): the sheet says so, and the person decides. */
  readonly unprotected: boolean
  /** Set only for a send the person made in the wallet page, by main: the sheet names the wallet as the asker, shows these rows and plans over the direct transfer alone. */
  readonly own?: OwnSendFacts
  /** Set only with `own`, by main: called once for each time the person confirms a route, before the sheet reaches for the network to prepare the payment, so that whoever asked knows a Pay is under way. */
  readonly onConfirm?: () => void
  /** Aborts when the sheet must go away unconfirmed, such as when the site's permission is taken back. */
  readonly signal: AbortSignal
}

/** How a payment the person confirmed ended. */
export type PaymentEnd =
  | { readonly kind: 'paid', readonly receipt: PaymentReceipt }
  | { readonly kind: 'failed' }

/**
 * `closed`: the sheet is gone and nothing was sent, whatever the person did or the sheet found (Cancel, Escape, no route). `confirmed`: the
 * person confirmed a route and the sheet is gone; `completion` settles when the payment has ended and may outlast the page.
 */
export type PaymentSheetResult =
  | { readonly kind: 'closed' }
  | { readonly kind: 'confirmed', readonly completion: Promise<PaymentEnd> }

export interface PaymentSheet {
  show (input: PaymentSheetInput): Promise<PaymentSheetResult>
}
