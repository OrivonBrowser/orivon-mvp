// What every executor is told of the records at a launch, before any leg is carried on.
import type { LegExecutor } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'

/**
 * A payout that ended a leg stays that leg's: every executor is told of each, finished legs included. So is a transaction a leg sent ahead of its own that no block
 * was shown to have, the leg itself having ended: it holds its address again.
 */
export function tellExecutors (payments: readonly StoredPayment[], executorFor: (facilitator: string) => LegExecutor | undefined): void {
  for (const payment of payments) {
    for (const stored of payment.legs) {
      if (stored.held?.payout !== undefined) executorFor(stored.leg.facilitator)?.adopt(stored.held)
      if (stored.pending !== undefined) executorFor(stored.leg.facilitator)?.adoptStep?.(stored.pending, payment.payer)
    }
  }
}
