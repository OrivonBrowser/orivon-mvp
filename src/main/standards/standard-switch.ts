// The person's switch on each standard, read for the broker from the registry of integrations: a standard is a row there (`builtin:std-<CODE>` for one Orivon
// defines, the row of the integration that brought it for an installed one), and the switch of that row is what the Standards list changes. Plain TypeScript.
import type { StandardSwitch } from '../../broker/use-contracts.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { StandardRegistryView } from '../../standards/registry.js'
import { standardId } from '../integrations/builtins/standards.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { noteStandardWaits, noteSwitchedOff } from './answer-form-notes.js'

/** Whether a row is the standard defined by the module `moduleCode`: the built-in row of an official one, or an installed integration that declares that code. */
const defines = (row: IntegrationEntry, moduleCode: string): boolean =>
  row.type === 'standard' && (row.builtIn ? row.id === standardId(moduleCode) : row.declaration?.type === 'standard' && row.declaration.code === moduleCode)

/**
 * Whether the person has `moduleCode`'s standard on. The switch is the state of the row that defines it: on when one is on, off when every one is off. A standard no row
 * defines yet has no switch to be off: an installed one is defined before its row is written, so that its own tests and the grants it asks for can run.
 * While `builtins.json` cannot be used the built-in standard rows are seeded on, so a standard the person switched off is served again until the file is mended: the limit
 * `blocked-lists.ts` words for every built-in, and not one this function can see.
 */
export function standardIsOn (entries: readonly IntegrationEntry[], moduleCode: string): boolean {
  const rows = entries.filter((row) => defines(row, moduleCode))
  return rows.length === 0 || rows.some((row) => row.state === 'on')
}

/** The rows the switch is read from and, for the words of a report alone, the integrations that wait for the person. */
type SwitchSource = Pick<IntegrationsService, 'entries'> & { readonly grants?: Pick<IntegrationsService['grants'], 'stopped'> }

/** The switch the broker is given: the rows are read at every ask, so a switch the person turned counts at once, and a registry that is not up reads as off. */
export function standardSwitchOf (integrations: () => SwitchSource | undefined): StandardSwitch {
  return {
    isOn: (moduleCode) => {
      const held = integrations()
      return held !== undefined && standardIsOn(held.entries(), moduleCode)
    },
    refused: (moduleCode) => {
      const held = integrations()
      const stops = held?.grants?.stopped()
      // A row whose integration waits for the person reads off whatever its own switch says, so turning the switch on would change nothing: the report says which of the two it was.
      const waits = stops !== undefined && held?.entries().some((row) => defines(row, moduleCode) && row.principal !== undefined && stops.has(row.principal)) === true
      if (waits) noteStandardWaits()
      else noteSwitchedOff(moduleCode)
    }
  }
}

/**
 * Whether the person has switched off the standard that defines `code`, as a page names it (a profile code too), read at every ask. The
 * readers of main that must not treat a grant of an off standard as serving use this; a code no module defines is not off, it is unknown.
 */
export function standardOffOf (view: Pick<StandardRegistryView, 'lookup'>, integrations: () => Pick<IntegrationsService, 'entries'> | undefined): (code: string) => boolean {
  const on = standardSwitchOf(integrations)
  return (code) => {
    const moduleCode = view.lookup(code)?.code
    return moduleCode !== undefined && !on.isOn(moduleCode)
  }
}

/**
 * `standardOffOf` for a page that only draws the fact: while the registry that holds the switch cannot be read it marks nothing, because the broker
 * refuses whatever a page says and a registry that is not up would otherwise make every standard look off.
 */
export function standardOffShown (view: Pick<StandardRegistryView, 'lookup'>, integrations: () => Pick<IntegrationsService, 'entries'> | undefined): (code: string) => boolean {
  const off = standardOffOf(view, integrations)
  return (code) => integrations() !== undefined && off(code)
}
