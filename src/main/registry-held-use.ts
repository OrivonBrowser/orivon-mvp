// The one published slot behind `orivon.use`'s re-ask of a grant at its use: the field of `SubsystemContext` that the control channel reads live.
// Split from registry.ts, which lists the rest. Tied to Electron through the context it extends; imports nothing from electron at runtime.
import type { HeldUse } from '../broker/use-contracts.js'
import type { SubsystemContext } from './registry.js'
import { createPublishedSlot } from './published-slot.js'

export interface HeldUseContext {
  /** Asks again, before a page that came over plain HTTP gets a handle to a code, about a grant given while the site's files were checked (`./consent/held-use.ts`); published by `codeGrantSubsystem`, read at the moment of the request. */
  readonly heldUse: HeldUse | undefined
}

export const heldUseSlot = createPublishedSlot<HeldUse>('heldUse', 'a second one could ask about a use that the first does not know is open, and a page could be asked twice at once')

/** The one sanctioned way to set `ctx.heldUse` -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishHeldUse (ctx: SubsystemContext, heldUse: HeldUse): void {
  heldUseSlot.publish(ctx, heldUse)
}
