// What the wallet's popover, the wallet button and the Health view read of the payments in progress, behind one door that exists before the
// payments do: the window that shows them is made before the payments start, and a listener added then must still hear the first change.
// The payments side provides the feed; this side owns its shape, so the wallet never imports the payments.
import type { PaymentsView } from './wallet-popover-view.js'

/** A payment that cannot go on without the person or a fix, as the facilitator's card tells it. */
export interface StuckPayment {
  readonly reason: string
  readonly since: number
}

export interface PaymentsFeed {
  readonly view: () => PaymentsView
  readonly askAgain: (id: string) => boolean
  readonly dismiss: (id: string) => boolean
  /** The person's word to stop waiting for a transaction a site sent from the address that held a payment back, in two presses. */
  readonly letGo: (id: string) => boolean
  /** Moves aside the file of payments in progress (`payments-file`) or of Lightning swaps (`swaps-file`) that this version does not read. */
  readonly setAside: (id: string) => boolean
  /** The stuck payment a facilitator's row tells of, if one is. */
  readonly stuckOf: (facilitatorId: string) => StuckPayment | undefined
}

export const NO_PAYMENTS: PaymentsView = { items: [], active: 0 }

/** The feed a private window is given: it moves no file aside, so its view offers no such button either. */
export const privatePaymentsFeed = <T extends PaymentsFeed>(feed: T): T => ({
  ...feed,
  view: () => {
    const view = feed.view()
    return { ...view, items: view.items.map((item) => ({ ...item, actions: item.actions.filter((action) => action !== 'set-aside') })) }
  },
  setAside: () => false
})

export interface PaymentsFeedDoor extends PaymentsFeed {
  /** Calls `listener` after every change of the payments, whether the feed was provided before or after it was added. Returns the removal. */
  readonly onChange: (listener: () => void) => () => void
}

let current: { readonly feed: PaymentsFeed, readonly stop: () => void } | undefined
const listeners = new Set<() => void>()

const notify = (): void => {
  for (const listener of [...listeners]) {
    try { listener() } catch (error) { console.warn(`[wallet] a payments listener failed: ${String(error)}`) }
  }
}

/** Told once the payments exist. `onChange` is how the feed says something moved; a second provision replaces the first. */
export function providePaymentsFeed (feed: PaymentsFeed, onChange: (listener: () => void) => () => void): void {
  current?.stop()
  current = { feed, stop: onChange(notify) }
  notify()
}

export const paymentsFeed: PaymentsFeedDoor = {
  view: () => current?.feed.view() ?? NO_PAYMENTS,
  askAgain: (id) => current?.feed.askAgain(id) ?? false,
  dismiss: (id) => current?.feed.dismiss(id) ?? false,
  letGo: (id) => current?.feed.letGo(id) ?? false,
  setAside: (id) => current?.feed.setAside(id) ?? false,
  stuckOf: (facilitatorId) => current?.feed.stuckOf(facilitatorId),
  onChange: (listener) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
}
