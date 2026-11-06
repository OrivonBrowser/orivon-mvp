// What every executor is told of the records at a launch, before any leg is carried on.
import { DIRECT_TRANSFER_ID } from '../../payments/facilitators/direct-transfer.js'
import type { LegExecutor } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'
import { earlierStep } from './payment-holds.js'

/**
 * A payout that ended a leg stays that leg's: every executor is told of each, finished legs included. So is a transaction a leg sent ahead of its own that no block
 * was shown to have, the leg itself having ended: it holds its address again. That takes only the chain and the nonce ledger, so the direct transfer's executor does it
 * for a leg whose own executor is gone (a facilitator uninstalled since), and the address is held all the same.
 */
export function tellExecutors (payments: readonly StoredPayment[], executorFor: (facilitator: string) => LegExecutor | undefined): void {
  for (const payment of payments) {
    for (const stored of payment.legs) {
      if (stored.held?.payout !== undefined) executorFor(stored.leg.facilitator)?.adopt(stored.held)
      const step = earlierStep(stored)
      if (step !== undefined) (executorFor(stored.leg.facilitator)?.adoptStep ?? executorFor(DIRECT_TRANSFER_ID)?.adoptStep)?.(step, payment.payer)
    }
  }
}
