// What a payment that stopped because its address was held remembers of what held it, and the person's word to let go of a hold that is a site's. The hold lives in the
// nonce ledger, in memory: it ends with the hold, at a restart, and so does what is remembered here.
import { AddressHeldError } from './executors/executor.js'
import type { NonceLedger } from './executors/nonce-ledger.js'
import type { StoredPayment } from './in-progress-model.js'
import { siteHoldOf } from './payment-holds.js'

export interface SiteHolds {
  /** Remembers the transaction an address-held payment waited for, when the ledger named it; any other end of a start forgets it. */
  readonly stopped: (paymentId: string, error: unknown) => void
  readonly forget: (paymentId: string) => void
  /** The transaction that held the address of each payment that stopped for it. */
  readonly heldBy: ReadonlyMap<string, string>
  /** Payments whose Let go was pressed once. */
  readonly armed: ReadonlySet<string>
  /** A press of Let go: the first shows what it does, the second lets the hold go. False when the payment has no site's hold to let go. */
  readonly press: (paymentId: string, payments: readonly StoredPayment[]) => boolean
}

export function createSiteHolds (holds: Pick<NonceLedger, 'holdOn' | 'letGo'> | undefined, log: (message: string) => void): SiteHolds {
  const heldBy = new Map<string, string>()
  const armed = new Set<string>()
  const forget = (paymentId: string): void => {
    heldBy.delete(paymentId)
    armed.delete(paymentId)
  }
  return {
    stopped (paymentId, error) {
      forget(paymentId)
      if (error instanceof AddressHeldError && error.holder !== undefined) heldBy.set(paymentId, error.holder)
    },
    forget,
    heldBy,
    armed,
    press (paymentId, payments) {
      const txid = siteHoldOf(payments, heldBy.get(paymentId), holds)
      if (txid === undefined || holds === undefined) return false
      if (!armed.has(paymentId)) {
        armed.add(paymentId)
        return true
      }
      forget(paymentId)
      holds.letGo(txid)
      log('[payments] the person let go of the hold of a site transaction on an address: a payment from it may now be signed at its nonce')
      return true
    }
  }
}
