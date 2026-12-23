// What every executor is told of the records at a launch, before any leg is carried on.
import type { LegExecutor } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'
import { earlierStep } from './payment-holds.js'
import { adoptEnded } from './runner-watch.js'

/**
 * A payout that ended a leg stays that leg's, and so does every Bitcoin send in the file (`adoptEnded`): every executor is told of each, finished legs included. So is a
 * transaction a leg sent ahead of its own that no block was shown to have, the leg itself having ended: it holds its address again. That takes only the chain and the nonce
 * ledger, so `takeUp` does it for a leg whose own executor is gone (a facilitator uninstalled since), and the address is held all the same.
 */
export function tellExecutors (payments: readonly StoredPayment[], executorFor: (facilitator: string, paymentId: string) => LegExecutor | undefined, log: (message: string) => void, takeUp?: LegExecutor['adoptStep']): void {
  adoptEnded(payments, executorFor, log)
  for (const payment of payments) {
    for (const stored of payment.legs) {
      const step = earlierStep(stored)
      if (step !== undefined) (executorFor(stored.leg.facilitator, payment.id)?.adoptStep ?? takeUp)?.(step, payment.payer)
    }
  }
}
