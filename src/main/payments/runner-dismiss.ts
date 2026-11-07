// The person's Dismiss of one entry of the panel: a record that could not be read, a payment that ended, a payment that holds its address, or a send that was tried and that no node shows.
import type { LegExecutor } from './executors/executor.js'
import type { StoredPayment } from './in-progress-model.js'
import type { InProgressStore } from './in-progress-store.js'
import { isTriedSend } from './payments-view.js'
import type { GiveUps } from './runner-give-up.js'
import { isEnded, letGo } from './runner-watch.js'

export interface DismissContext {
  readonly payments: () => readonly StoredPayment[]
  /** The ids of the records that could not be read, in the order the panel lists them. */
  readonly unreadable: string[]
  readonly store: Pick<InProgressStore, 'write'>
  readonly giveUps: GiveUps
  /** What stops the driver of each running payment. */
  readonly halts: ReadonlyMap<string, AbortController>
  readonly executorFor: (facilitatorId: string, paymentId: string) => LegExecutor | undefined
  readonly log: (message: string) => void
  readonly changed: () => void
  readonly settle: (payment: StoredPayment) => void
  readonly remove: (id: string) => void
}

export function createDismiss (context: DismissContext): (id: string) => boolean {
  const { unreadable, store, giveUps, halts, log } = context
  return (id) => {
    const unread = /^unreadable-(\d+)$/.exec(id)
    if (unread !== null) {
      const at = Number(unread[1])
      if (at >= unreadable.length) return false
      unreadable.splice(at, 1)
      store.write(context.payments(), unreadable)
      context.changed()
      return true
    }
    const payment = context.payments().find((each) => each.id === id)
    if (payment === undefined) return false
    const ended = isEnded(payment)
    // A payment stuck behind a missing transaction is let go of its address after its next step, never dismissed. Main has kept the two presses apart in time (`dismissRisk`).
    const pressed = giveUps.press(payment, ended)
    if (pressed === 'asked') return true
    if (pressed === 'none' && !payment.legs.some(isTriedSend)) return false
    // A send that was tried and that no node shows is let go while its payment goes on: the site is told it failed, as it is when the send is given up. The file without the payment
    // is written first, and a disk that refuses leaves the payment as it was, since the next launch would take up again a payment whose site had been told it failed. Its driver,
    // which may be waiting on a node, is stopped next, so that nothing is sent or noted for the payment once it is gone.
    if (!store.write(context.payments().filter((each) => each.id !== id), unreadable)) { log(`[payments] payment ${id}: Dismiss did nothing, because the file could not be saved`); return false }
    halts.get(id)?.abort()
    if (!ended) context.settle(payment)
    giveUps.release(payment)
    letGo(payment, context.executorFor, log)
    context.remove(id)
    return true
  }
}
