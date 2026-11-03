// `orivon.pay`'s one published slot: the field of `SubsystemContext` that the control channel reads live to reach the payments.
// Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { PayHost } from '../broker/transport/ipc-validation.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface PayContext {
  /** What `orivon.pay` reaches (`./payments/pay-request.ts`), published in `main/index.ts` once the shell exists and read at the moment of the call. */
  readonly payHost: PayHost | undefined
}

export const payHostSlot = createPublishedSlot<PayHost>('payHost', 'a second one would keep a second set of payments and pending sheets, and a tab could have one on screen in each')

/** The one sanctioned way to set `ctx.payHost` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPayHost (ctx: SubsystemContext, payHost: PayHost): void {
  payHostSlot.publish(ctx, payHost)
}
