// The published slot behind the person's pinning service: the client the package installs, with the setup it holds. Nothing reads it now, since the package's page sets the service up through the integration. It is a slot beside
// `SubsystemContext` rather than a field of it; a reader asks `installedPinningSlot.get(ctx)` and treats `undefined` as no service. The shell's own reading of what
// the service holds is `src/main/registry-pinning.ts`. Tied to Electron through the context type; imports nothing from electron at runtime.
import { createPublishedSlot } from '../../../main/published-slot.js'
import type { SubsystemContext } from '../../../main/registry.js'
import type { InstalledPinning } from './pinning/install-pinning.js'

export const installedPinningSlot = createPublishedSlot<InstalledPinning>('installedPinning', 'a second one would keep a second copy of the person\'s token, so a service forgotten from one would still be asked by the other')

/** The one sanctioned way to set the installed pinning of a context -- see `publishBroker`'s own doc; same guarantee, same reason. */
export function publishInstalledPinning (ctx: SubsystemContext, pinning: InstalledPinning): void {
  installedPinningSlot.publish(ctx, pinning)
}
