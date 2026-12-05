// Brings the on/off switches of an earlier build's settings into the rows of the packets that took their services over. A person who had the switch off finds the row
// that took over Off, once: the setting leaves the file when the registry has kept the row, so a later start never puts it back over what the person set since. Nothing is
// carried while the row is not in the registry yet (the file keeps the setting for the next start), and a private window carries nothing and reads nothing from the file.
import { useModeOfEarlier } from './builtins/loading.js'
import type { IntegrationsService } from './integrations-service.js'
import type { CarriedRow } from './registry-assembly.js'

/** What the settings store offers for a key it no longer owns. */
export interface RetiredSettings {
  readonly retiredValue: (key: string) => unknown
  readonly dropRetired: (key: string) => void
}

export interface CarriedSettingsDeps {
  readonly service: IntegrationsService
  readonly settings: RetiredSettings
  /** The rows the build's packets took over, each with the setting that switched its service, when the earlier build had one. */
  readonly carries: readonly CarriedRow[]
  readonly log?: (message: string) => void
}

/** How many rows the start gave Off. */
export function migrateCarriedSettings (deps: CarriedSettingsDeps): number {
  const { service, settings, carries } = deps
  if (service.privateSession) return 0
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  let carried = 0
  for (const carry of carries) {
    if (carry.setting === undefined) continue
    const value = settings.retiredValue(carry.setting)
    if (value === undefined) continue
    // Only a switch that was off carries; a value that is not a boolean, or is on, has nothing to give the row.
    if (value !== false) { settings.dropRetired(carry.setting); continue }
    const result = service.change(useModeOfEarlier(carry.from, 'off', carries))
    if (!result.ok) {
      log(`[integrations] the earlier switch ${carry.setting} could not be given to its row (${result.reason}); the settings file keeps it for the next start`)
      continue
    }
    settings.dropRetired(carry.setting)
    carried += 1
  }
  return carried
}
