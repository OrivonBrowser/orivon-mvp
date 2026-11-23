// The published slot behind the folders loaded as integrations: read by the Integrations page's domain, written once by the install's subsystem, and only where this
// window holds folders. It is a slot beside `SubsystemContext` rather than a field of it; a reader asks `unpackedSlot.get(ctx)` and treats `undefined` as no folders.
// Tied to Electron through the context type; imports nothing from electron at runtime.
import type { SubsystemContext } from './registry.js'
import type { UnpackedRunner } from './integrations/unpacked-commands.js'
import { createPublishedSlot } from './published-slot.js'

export const unpackedSlot = createPublishedSlot<UnpackedRunner>('unpacked', 'a second one would keep a second record of the folders loaded, so a folder removed from one would still be listed and reloaded by the other')

/** The one sanctioned way to set the folders of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishUnpacked (ctx: SubsystemContext, unpacked: UnpackedRunner): void {
  unpackedSlot.publish(ctx, unpacked)
}
