// The published slot behind the person's pinning service, as the shell reads it: what the service holds of the folders a site published. It is a slot beside
// `SubsystemContext` rather than a field of it, written once by the IPFS package when the standards install; a reader asks `pinningSlot.get(ctx)` and treats
// `undefined` as no service. Tied to Electron through the context type; imports nothing from electron at runtime.
import type { PinningService } from './announce/pin-port.js'
import { createPublishedSlot } from './published-slot.js'
import type { SubsystemContext } from './registry.js'

export interface PublishedPinning {
  readonly service: PinningService
}

export const pinningSlot = createPublishedSlot<PublishedPinning>('pinning', 'a second one would keep a second copy of the person\'s token, so a service forgotten from one would still be asked by the other')

/** The one sanctioned way to set the pinning of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishPinning (ctx: SubsystemContext, pinning: PublishedPinning): void {
  pinningSlot.publish(ctx, pinning)
}
