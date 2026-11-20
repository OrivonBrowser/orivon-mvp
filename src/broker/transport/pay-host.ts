// What `pay.request` and `pay.status` need from main: the part of a payment that is not the broker's. The transport checks the shape of
// the page's message and asks the person for the right to ask (the `request` group of PAY_0_1, once per site); main decides the rest,
// from the sending tab and not from the payload (src/main/payments/pay-request.ts). Types only: nothing here performs I/O.

import type { PaymentReceipt, PaymentRequest, PaymentStatus } from '../../contracts/index.js'

/** The right to ask for a payment as one site holds it, until released. */
export interface PayGrant {
  /** Aborts when the site's permission is taken back (a revoke, the end of an Only this time grant, forgetting the site). */
  readonly signal: AbortSignal
  /** Frees the broker's in-flight slot; safe to call twice. */
  release (): void
  /**
   * Whether the person has the standard of the payments switched off, read when asked. The right stays held while it is off and serves again when it is on, so
   * this is a state the payment is told of and not an end of `signal`. Absent for a payment that rests on no right of a site (a link, the wallet's own send).
   */
  readonly standardOff?: () => boolean
}

export interface PayBegin {
  /** The origin the transport derived from the sending frame. */
  readonly origin: string
  readonly request: PaymentRequest
  /** The sending WebContents, opaque here: the tab this payment is shown on and the input the browser saw on it. */
  readonly sender: unknown
  /** True while the tab's top frame is still on `origin`. */
  readonly stillOn: () => boolean
  /** Asks the person once for the site's right to ask for payments and resolves the held right; rejects `denied` when the person declined or declined earlier. */
  readonly grant: () => Promise<PayGrant>
  /** Aborts when the call's own budget ends: nothing may be shown for a call whose answer the page will never get. */
  readonly abandoned: AbortSignal
}

export interface PayStatusCall {
  readonly origin: string
  readonly id: string
  /** The status the page last read: the call waits for a change from it. Absent, it answers at once. */
  readonly since?: PaymentStatus
  readonly abandoned: AbortSignal
}

export interface PayStatusAnswer {
  readonly status: PaymentStatus
  readonly receipt?: PaymentReceipt
}

export interface PayHost {
  /** Accepts the request for asking and answers with the payment's id before the sheet opens. */
  begin (call: PayBegin): Promise<{ readonly id: string }>
  /** Where a payment of this origin is. An id that is unknown, another origin's or forgotten gets one and the same answer. */
  status (call: PayStatusCall): Promise<PayStatusAnswer>
}

export interface PayCtx {
  readonly payHost?: PayHost | undefined
}
