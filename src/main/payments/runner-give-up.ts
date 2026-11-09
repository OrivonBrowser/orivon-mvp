// The person's word on a payment that holds its address, kept apart from the driver that carries it out. The two presses of Dismiss are main's (`../wallet/dismiss-arm.ts`),
// kept apart in time, and the panel shows what Dismiss does between them (`dismissRisk`); a press that reaches the runner is acted on. A payment stuck behind a missing
// transaction may still be mined, so it is let go of the address and never of the payment: the driver goes on with it, and the site is told what became of it. An ended
// payment that holds the address for a transaction no block has shown loses that hold and its record.
import type { LegState } from './executors/executor.js'
import type { NonceLedger } from './executors/nonce-ledger.js'
import { approvalNonces } from './executors/thorchain-state.js'
import type { StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { earlierStep, heldSteps, stuckBehind } from './payment-holds.js'

export interface GiveUps {
  /**
   * A press of Dismiss on `payment`: `none` when there is nothing to dismiss, `asked` when the payment is stuck and goes on, so that the address is let go of after the leg's next
   * step, `remove` when the record of an ended payment is to go now, its held transactions let go.
   */
  readonly press: (payment: StoredPayment, ended: boolean) => 'none' | 'asked' | 'remove'
  /** Lets go of the transactions an ended payment still holds its address for, once its record is gone from the file. */
  readonly release: (payment: StoredPayment) => void
  /** After a step of the leg `payment` is at, which left `next`: acts on the person's word if the leg is still sent and still stuck, and drops it if not. */
  readonly afterStep: (payment: StoredPayment, next: LegState) => void
  readonly forget: (id: string) => void
}

export function createGiveUps (deps: { readonly holds: Pick<NonceLedger, 'holdOn' | 'letGo'> | undefined, readonly log: (message: string) => void, readonly changed: () => void }): GiveUps {
  const { holds } = deps
  /** The payments whose let-go waits for the end of the step in flight. */
  const asked = new Set<string>()
  return {
    forget (id) { asked.delete(id) },
    press (payment, ended) {
      if (ended) return 'remove'
      if (stuckBehind(payment, holds) === undefined) return 'none'
      asked.add(payment.id)
      return 'asked'
    },
    release (payment) {
      for (const step of heldSteps(payment, holds)) {
        deps.log(`[payments] a transaction a payment sent ahead of its own was let go while no block showed it: nonce ${String(step.nonce)}`)
        holds?.letGo(step.txid)
      }
    },
    afterStep (payment, next) {
      const missing = next.phase === 'broadcast' ? holds?.holdOn(next.txid)?.missing : undefined
      if (asked.delete(payment.id) && missing !== undefined) {
        // The step in flight left the leg sent and still stuck: its earlier transaction goes first, so the floor goes back only when the leg's own is let go.
        const current = payment.legs.find((stored) => !isFinishedState(stored.state))
        const earlier = current === undefined ? undefined : earlierStep(current)
        if (earlier !== undefined) holds?.letGo(earlier.txid, missing)
        holds?.letGo(next.txid, undefined, approvalNonces(next))
        deps.log(`[payments] a payment that waited behind a missing transaction was let go and is still followed: nonce ${String(next.nonce)}, missing number ${String(missing)}`)
        deps.changed()
      }
    }
  }
}
