// Brings the settings of an earlier build into the rows of the packets that took their services over: a person who had the switch off finds the row that took over Off, a
// person who had chosen another source finds the rows as that choice left them. Once: the setting leaves the file when the registry has kept the rows, so a later start never
// puts it back over what the person set since. Nothing is carried while a row is not in the registry yet (the file keeps the setting for the next start), a row the person has Off
// is never raised, and a private window carries nothing and reads nothing from the file.
import { modeOfEarlier, useModeOfEarlier } from './builtins/loading.js'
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
  /** Whether the load order the settings file held was brought into the registry at this start: a setting that yields to it is then read as nothing. */
  readonly orderBrought?: boolean
  readonly log?: (message: string) => void
}

/** How many rows the start gave a mode from a setting. */
export function migrateCarriedSettings (deps: CarriedSettingsDeps): number {
  const { service, settings, carries } = deps
  if (service.privateSession) return 0
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  let carried = 0
  for (const key of new Set(carries.flatMap((carry) => carry.setting === undefined ? [] : [carry.setting.key]))) {
    const value = settings.retiredValue(key)
    if (value === undefined) continue
    let kept = false
    for (const carry of carries) {
      const setting = carry.setting
      // Only the value the carry reads gives a row its mode; any other has nothing to give.
      if (setting === undefined || setting.key !== key || setting.when !== value) continue
      if (setting.yieldsToOrder === true && deps.orderBrought === true) continue
      if (setting.mode !== 'off' && modeOfEarlier(service.entries(), carries, carry.from) === 'off') continue
      const result = service.change(useModeOfEarlier(carry.from, setting.mode, carries))
      if (!result.ok) {
        log(`[integrations] the earlier setting ${key} could not be given to its row (${result.reason}); the settings file keeps it for the next start`)
        kept = true
        continue
      }
      carried += 1
    }
    if (!kept) settings.dropRetired(key)
  }
  return carried
}
