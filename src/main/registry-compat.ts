// The page doors' one published slot: the field of `SubsystemContext` that the control channel reads live to reach them. Split from registry.ts, which lists the rest. Tied to Electron
// through the context it extends; imports nothing from electron at runtime.
import type { CompatHost } from '../broker/transport/control-ctx.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface CompatContext {
  /**
   * The page doors this process serves (`./wallet/page-door-install.ts`). Published once the wallet's codes are installed; a call that arrives before is answered
   * `unavailable`, and `../broker/transport/ipc.ts` reads it live on every call.
   */
  readonly compat: CompatHost | undefined
}

export const compatSlot = createPublishedSlot<CompatHost>('compat', 'a second one would answer a page\'s wallet requests from a second set of accounts, and a page could be shown an address the first never gave it')

/** The one sanctioned way to set `ctx.compat` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishCompat (ctx: SubsystemContext, compat: CompatHost): void {
  compatSlot.publish(ctx, compat)
}
