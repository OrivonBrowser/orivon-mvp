// What a payment that stopped because its address was held remembers of what held it, and the person's word to let go of a hold that is a site's. The hold lives in the
// nonce ledger, in memory: it ends with the hold, at a restart, and so does what is remembered here. The two presses of Let go are a pair like the two of a Dismiss
// (`../wallet/dismiss-arm.ts`): a second press made at once is a double-click and starts the pair over, and a first press that is not followed by a second in time is
// forgotten, with the panel told, so a press made long after is a first one again.
import { createPairArm, DISMISS_ARM_MS } from '../wallet/dismiss-arm.js'
import { AddressHeldError } from './executors/executor.js'
import type { RequestHold } from './executors/executor.js'
import type { PlaceLedger } from './executors/place-ledger.js'
import type { StoredPayment } from './in-progress-model.js'
import { siteHoldOf } from './payment-holds.js'

const afterMs = (ms: number, fire: () => void): (() => void) => {
  const timer = setTimeout(fire, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

export interface SiteHolds {
  /** Remembers the transaction an address-held payment waited for, or the request of a site it was told of, when the ledger named one; any other end of a start forgets it. */
  readonly stopped: (paymentId: string, error: unknown) => void
  readonly forget: (paymentId: string) => void
  /** The transaction that held the address of each payment that stopped for it. */
  readonly heldBy: ReadonlyMap<string, string>
  /** The request of a site that held the address of each payment that stopped for it before the person had answered: only the person ended it, so nothing was waited for. */
  readonly requests: ReadonlyMap<string, RequestHold>
  /** Payments whose Let go was pressed once. */
  readonly armed: ReadonlySet<string>
  /** A press of Let go: the first shows what it does, the second lets the hold go; the panel is told of either. False when the payment has no site's hold to let go. */
  readonly press: (paymentId: string, payments: readonly StoredPayment[]) => boolean
  /** Cancels the timers of the presses that wait for a second. */
  readonly stop: () => void
}

/** `now` is the clock the presses are timed on; `after` calls `fire` after `ms` and returns what cancels it; `changed` tells the panel that a press was made or forgotten. */
export function createSiteHolds (holds: Pick<PlaceLedger, 'holdOn' | 'letGo'> | undefined, log: (message: string) => void, changed: () => void, now: () => number, after = afterMs): SiteHolds {
  const heldBy = new Map<string, string>()
  const requests = new Map<string, RequestHold>()
  const armed = new Set<string>()
  const pairs = createPairArm(now)
  const timers = new Map<string, () => void>()
  const disarm = (paymentId: string): void => {
    armed.delete(paymentId)
    pairs.disarm(paymentId)
    timers.get(paymentId)?.()
    timers.delete(paymentId)
  }
  const forget = (paymentId: string): void => {
    heldBy.delete(paymentId)
    requests.delete(paymentId)
    disarm(paymentId)
  }
  return {
    stopped (paymentId, error) {
      forget(paymentId)
      if (error instanceof AddressHeldError && error.holder !== undefined) heldBy.set(paymentId, error.holder)
      if (error instanceof AddressHeldError && error.request !== undefined) requests.set(paymentId, error.request)
    },
    forget,
    heldBy,
    requests,
    armed,
    press (paymentId, payments) {
      const txid = siteHoldOf(payments, heldBy.get(paymentId), holds)
      if (txid === undefined || holds === undefined) return false
      if (pairs.press(paymentId, txid) === 'dismiss') {
        forget(paymentId)
        holds.letGo(txid)
        log('[payments] the person let go of the hold of a site transaction on an address: a payment from it may now be signed at its nonce')
      } else {
        // A first press, or a second one made too soon, waits for a second in its time: the pair is armed for this transaction, and the panel says so.
        pairs.arm(paymentId, txid)
        armed.add(paymentId)
        timers.get(paymentId)?.()
        timers.set(paymentId, after(DISMISS_ARM_MS, () => { disarm(paymentId); changed() }))
      }
      changed()
      return true
    },
    stop () {
      for (const paymentId of [...timers.keys()]) disarm(paymentId)
    }
  }
}
