import { paymentsFeed } from '../../wallet/payments-feed.js'
import type { ShellStatePart } from '../shell-state-parts.js'

/** How many payments are running or waiting for the person, for the badge on the wallet button. Read from memory on every push; a change that leaves the count where it was pushes nothing. */
export const paymentsStatePart: ShellStatePart = {
  name: 'payments',
  // Not in a private window: payments are not available there, and the wallet button must not say otherwise.
  read: ({ services }) => ({ paymentsInProgress: services.isPrivate ? 0 : paymentsFeed.view().active }),
  watch: ({ services }, push) => {
    if (services.isPrivate) return () => {}
    let shown = paymentsFeed.view().active
    return paymentsFeed.onChange(() => {
      const now = paymentsFeed.view().active
      if (now === shown) return
      shown = now
      push()
    })
  }
}
