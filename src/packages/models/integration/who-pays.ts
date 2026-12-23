// The one rule about money: a call never moves, unasked, from a connection the person pays for with a plan to one they pay for request by request.
import type { Billing } from '../gui-wire.js'

export interface PaymentWalk {
  /** Whether the connection may be asked now. */
  passes: (connection: { readonly billing: Billing }) => boolean
  /** The connection was tried and could not answer. */
  missed: (connection: { readonly billing: Billing }) => void
  /**
   * Whether a call nothing answered must end here: a plan was tried and the person does not allow paying per request, so no other provider of the browser's may be asked either. The caller throws `limit`.
   */
  held: () => boolean
}

/**
 * `paid` is the person's switch, read when a connection is considered, since they may change it while a call waits. `passedOver` says a row above this provider
 * could not be asked (`IntegrationCallContext.passedOver`): it may be a plan, so a connection paid per request is held back as after a plan that missed.
 */
export function paymentWalk (paid: () => boolean, passedOver = false): PaymentWalk {
  let planMissed = false
  let heldBack = false
  return {
    passes: (connection) => {
      if (connection.billing !== 'per-request' || paid() || !(planMissed || passedOver)) return true
      heldBack = true
      return false
    },
    missed: (connection) => { if (connection.billing === 'subscription') planMissed = true },
    held: () => (planMissed || heldBack) && !paid()
  }
}
