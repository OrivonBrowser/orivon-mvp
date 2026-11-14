// The earlier payments that sent a Bitcoin transaction which may still be mined, which the payment sheet names to the person who is about to pay again: one no node
// shows yet, and one a node showed after the site was told the payment had failed. The ledger of sends (`./executors/unresolved-sends.ts`) knows which transactions
// are held; the payments know whom they paid and for which site.
import { ownSendRootOf } from '../wallet/own-send-origin.js'
import { isLateArrival } from './executors/executor.js'
import type { LegPhase } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'

/** One earlier payment that may still arrive. */
export interface PendingPayment {
  /** The site the payment was made for. */
  readonly origin: string
  /** Where the payment's last step delivers: the address that was paid. */
  readonly payee: string
  /** What the person confirmed, as a decimal in `unit`. */
  readonly amount: string
  readonly unit: string
  /** The Bitcoin transaction that may still be mined. */
  readonly txid: string
  /** The Bitcoin address that sent it: a new Bitcoin payment from the same address is built on its coins. */
  readonly from: string
  /** A node showed it after the site was told the payment had failed: it is being mined, not waiting to be seen. */
  readonly late?: true
}

/** The phases of a leg whose transaction no node showed: the ledger also holds a send a node showed and that is not done, which is named only when the site was told it had failed. */
const NOT_SHOWN: readonly LegPhase[] = ['signed', 'broadcast', 'failed']

/** The payments with a step whose Bitcoin transaction is in `held` (the ids the ledger of sends holds) and may still be mined, one entry for each such transaction. */
export function pendingPayments (payments: readonly StoredPayment[], held: ReadonlySet<string>): readonly PendingPayment[] {
  return payments.flatMap((payment) => {
    const payee = payment.legs[payment.legs.length - 1]?.destination
    if (payee === undefined) return []
    return payment.legs.flatMap((stored) => {
      const state = stored.held
      if (state === undefined || state.network !== 'bitcoin' || !held.has(state.txid)) return []
      const late = isLateArrival(state)
      if (!late && !NOT_SHOWN.includes(state.phase)) return []
      return [{ origin: ownSendRootOf(payment.payer), payee, amount: payment.amount, unit: payment.unit.symbol, txid: state.txid, from: state.from, ...(late ? { late: true as const } : {}) }]
    })
  })
}
