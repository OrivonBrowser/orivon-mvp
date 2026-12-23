// Transcribed from docs/architecture/capability-api.md's "orivon.pay" section.
//
// pay.ts - Asking the browser for a payment, not for a wallet
//
// Held in its own file so capability-api.ts stays under the source-size
// limit; `Orivon.pay` there is the only member that points here.

import type { Handle } from './handles.js'
import type { StandardCode } from './standards.js'

/**
 * How much the site asks for. `value` is a plain decimal string (`'25.00'`,
 * `'0.00021'`): no sign, no exponent, no separators, never a number, so no
 * rounding happens on the way. `unit` is a currency or asset the browser
 * lists (`'USD'`, `'EUR'`, `'BTC'`, `'ETH'`, `'USDC'`); a unit it does not
 * list is `'invalid'`. A fiat unit is a price, not something received: what
 * the site receives is always an entry of `accepts`.
 */
export interface PaymentAmount {
  readonly value: string
  readonly unit: string
}

/**
 * One way the site can be paid. A request lists several, and the person's
 * browser picks among them with the person: the site never learns which
 * assets the person holds or which entry they would have used until one is
 * paid.
 *
 * There is no card entry. Every entry names a `code`, and a card is not one.
 */
export interface PaymentAccept {
  /** The standard code of the chain that receives the money (`'ETH_0_1'`, `'BTC_0_1'`). */
  readonly code: StandardCode
  /** The token or coin received, by the symbol the browser lists. Absent: the chain's own coin. */
  readonly asset?: string
  /**
   * Where it is received, in the address form of `code`'s chain. The browser
   * reads the form of an `'ETH_0_1'` address itself, and a malformed one is
   * `'invalid'`. Any other is for the person's Crypto of that chain to judge
   * once the call has answered: one it refuses, or that no Crypto could judge,
   * opens no sheet and ends as a payment the person closed, with only the
   * person told why. No address that nothing read is ever paid. PROVISIONAL: required even
   * when `lightning` is given, so a Lightning-only payee cannot be expressed
   * yet; the first site that needs one settles it.
   */
  readonly to: string
  /** The network of `code` by the name the browser lists, such as a test network. Absent: its main network. */
  readonly chain?: string
  /**
   * A BOLT11 invoice (`'lnbc..'`) that is this same payment by another way,
   * for a Bitcoin `code` only. The sheet may offer it as a route of this
   * entry. When the invoice carries its own amount, `PaymentRequest.amount`
   * still names the price and the browser offers the route only if the two
   * agree.
   */
  readonly lightning?: string
}

export interface PaymentRequest {
  readonly amount: PaymentAmount
  /** At least one and at most `PAY_LIMITS.accepts`. More, or none, is `'invalid'`. */
  readonly accepts: readonly PaymentAccept[]
  /** The site's own label for this payment (`'order-1042'`). The person sees it in the sheet; nothing else reads it. */
  readonly reference?: string
  /**
   * When the site stops accepting this payment, an ISO 8601 time in UTC
   * (`'2026-10-18T20:00Z'`). The browser offers no route it expects to finish
   * after it, and pays nothing once it has passed.
   */
  readonly deadline?: string
}

/**
 * Where a payment is, as the page sees it. The page sees the outcome of the
 * person's choices and never the reason for any of them.
 *
 * - `'asking'`: the sheet is open. One state whatever the sheet shows: routes
 *   to pick, a notice that nothing can pay this, a private window's notice,
 *   or the signing steps of a route just confirmed.
 * - `'paying'`: the sheet is closed on a route the person confirmed, and the
 *   payment has not completed. It can outlast the page.
 * - `'paid'`: complete; `done` resolved.
 * - `'denied'`: the sheet closed and nothing was sent. Cancel, Escape, a
 *   signature refused before anything went out, nothing that could pay and a
 *   private window all end here and look alike.
 * - `'failed'`: the person confirmed a route and the payment did not
 *   complete. Funds may have moved; the person's wallet shows where.
 */
export type PaymentStatus = 'asking' | 'paying' | 'paid' | 'denied' | 'failed'

/**
 * Proof the site was paid, for the entry that was. Exactly one of `txid` and
 * `preimage` is present.
 */
export type PaymentReceipt =
  | {
      /** The index in `PaymentRequest.accepts` of the entry that was paid. */
      readonly accepted: number
      /** The transaction that paid the payee, on the chain of that entry, in that chain's own spelling. */
      readonly txid: string
      readonly preimage?: never
    }
  | {
      readonly accepted: number
      /** The preimage a Lightning payment proves itself with, as 64 lowercase hex characters. */
      readonly preimage: string
      readonly txid?: never
    }

/**
 * A payment the page asked for. It is returned as soon as the request is
 * accepted for asking, before the person has answered, so a page that is
 * slow, closed or timed out cannot ask a second time for the same payment
 * unaware that the first is still on screen.
 *
 * `close()` releases this page's view of the payment and nothing else. It
 * does not withdraw a sheet that is open, stop a payment the person
 * confirmed, or open anything again. After it, `done` still settles as it
 * would have.
 *
 * `closed` resolves when `close()` is called or the payment reaches `'paid'`,
 * `'denied'` or `'failed'`, and never rejects, so it tells a page nothing the
 * status does not and a page that never reads it sees no unhandled rejection.
 */
export interface PaymentHandle extends Handle {
  /** Names this payment; unguessable, and meaningful to the asking origin only. */
  readonly id: string
  status(): Promise<PaymentStatus>
  /**
   * Resolves with the receipt when the site has been paid. Rejects `'denied'`
   * with the one message and no other field when the payment ends `'denied'`,
   * and `'unreachable'` when it ends `'failed'`, also with one message and no
   * `platformCode` or other field, so an engine's detail (a swap refund, say)
   * never tells the page which route, and so which asset, the person used. A page that never reads
   * `done` sees no unhandled rejection from it.
   */
  readonly done: Promise<PaymentReceipt>
}

/**
 * `orivon.pay`: ask the browser for a payment. The site says how much and in
 * which ways it can be paid; the browser shows the person the routes that
 * would pay it, the person picks one, and the browser does the rest. The
 * site never names a wallet, a facilitator or a route, and learns nothing
 * about the person's holdings.
 *
 * Needs a transient user activation, as `fs.userSelected` does, and the
 * person's permission for the site to ask for payments. The first call from
 * a site with no answer on record asks the person, in the panel, for the
 * `request` group of `PAY_0_1` before the sheet opens. A call without a
 * transient activation, or from a site whose permission was refused,
 * rejects `'denied'` and opens no sheet.
 *
 * The call resolves a `PaymentHandle` once the request is accepted for
 * asking; the person's answer comes through the handle. Rejects:
 * - `'invalid'` for a request that breaks the shape above, a unit the
 *   browser does not list, a code it has no address form for, or an address
 *   the browser itself can tell is not in its chain's form (`PaymentAccept.to`);
 * - `'limit'` while the same tab's earlier payment still has its sheet open;
 * - `'unavailable'` for a caller that cannot be shown a sheet at all, decided
 *   before anything about the person is read: one that is not a normal tab's
 *   page.
 *
 * EVERY PAYMENT THAT ENDS UNPAID AFTER ITS SHEET WAS SHOWN ENDS THE SAME
 * WAY, and only when the person closes the sheet: `done` rejects `'denied'`,
 * the same message and no other field, and `status()` reads `'asking'` until
 * then and `'denied'` after. Whether the person had anything to pay with, has
 * a Crypto that can judge the address, or is in a private window, never reaches the page, by this code or by the
 * state; the sheet alone tells the person why. A page that could tell would
 * have a question worth one click each time (can this person pay 20? 21?)
 * and would learn the person's balances by bisecting the amount.
 *
 * PROVISIONAL (settled by the first ported app whose payment logic must run
 * in a child process): `pay` works from a page and from a Worker the page
 * itself started, a dedicated one or a `worker_threads` thread. A call from
 * an app's child process (ADR-0046's child host: fork, spawn, exec) or from a
 * thread such a child started is `'unavailable'` at once, with no sheet, and
 * borrows no page's click. Widening this later is additive.
 */
export interface OrivonPay {
  (request: PaymentRequest): Promise<PaymentHandle>
}

/** Bounds on `orivon.pay`. */
export const PAY_LIMITS = {
  /** Entries in `PaymentRequest.accepts`. */
  accepts: 8
} as const
