// The published slot behind the person's pinning service: read by the Settings page's domain, written once by the standards' installer. It is a slot beside
// `SubsystemContext` rather than a field of it; a reader asks `pinningSlot.get(ctx)` and treats `undefined` as no service. Tied to Electron through the
// context type; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { InstalledPinning } from './pinning/install-pinning.js'
import { createPublishedSlot } from './published-slot.js'

export const pinningSlot = createPublishedSlot<InstalledPinning>('pinning', 'a second one would keep a second copy of the person\'s token, so a service forgotten from one would still be asked by the other')

/** The one sanctioned way to set the pinning of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPinning (ctx: SubsystemContext, pinning: InstalledPinning): void {
  pinningSlot.publish(ctx, pinning)
}
