// What a facilitator's row says when a payment cannot go on at one of its legs: failing, with the words of the payment's reason and the moment it
// stuck. The payment belongs to the person and the site they paid, so the condition stays on the pages of the browser and no site that lists the
// integrations is told it. Registered where the payments start, so the registry of conditions names no payment.
import { failing } from '../integrations/own-conditions.js'
import type { OwnConditions } from '../integrations/own-conditions.js'
import type { PaymentsFeedDoor } from '../wallet/payments-feed.js'

/** Takes the stuck-payment condition of the payment rows. Returns the removal. */
export function registerStuckPayments (conditions: Pick<OwnConditions, 'register'>, feed: Pick<PaymentsFeedDoor, 'stuckOf' | 'onChange'>): () => void {
  return conditions.register({
    matches: (entry) => entry.type === 'payment',
    read: (entry) => {
      const stuck = feed.stuckOf(entry.id)
      return stuck === undefined ? undefined : failing(stuck.reason, stuck.since, 1)
    },
    listed: false,
    onChange: feed.onChange
  })
}
