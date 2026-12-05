// The published slot behind the node's settings, as the package's page reads them. A reader asks `installedNodeSettingsSlot.get(ctx)` and treats `undefined` as the
// standards not started. Tied to Electron through the context type; imports nothing from electron at runtime.
import { createPublishedSlot } from '../../../../main/published-slot.js'
import type { SubsystemContext } from '../../../../main/registry.js'
import type { InstalledNodeSettings } from './node-settings.js'

export const installedNodeSettingsSlot = createPublishedSlot<InstalledNodeSettings>('installedNodeSettings', 'a second one would keep a second copy of what the person set, so a change made through one would not reach the other')

export function publishInstalledNodeSettings (ctx: SubsystemContext, settings: InstalledNodeSettings): void {
  installedNodeSettingsSlot.publish(ctx, settings)
}
