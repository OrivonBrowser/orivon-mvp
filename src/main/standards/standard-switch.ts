// The person's switch on each standard, read for the broker from the registry of integrations: a standard is a row there (`builtin:std-<CODE>` for one Orivon
// defines, the row of the integration that brought it for an installed one), and the switch of that row is what the Standards list changes. Plain TypeScript.
import type { StandardSwitch } from '../../broker/use-contracts.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { standardId } from '../integrations/builtins/standards.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { noteSwitchedOff } from './answer-form-notes.js'

/** Whether a row is the standard defined by the module `moduleCode`: the built-in row of an official one, or an installed integration that declares that code. */
const defines = (row: IntegrationEntry, moduleCode: string): boolean =>
  row.type === 'standard' && (row.builtIn ? row.id === standardId(moduleCode) : row.declaration?.type === 'standard' && row.declaration.code === moduleCode)

/** Whether a row that defines `moduleCode` is on. A standard no row defines is off, as is one whose row is off, so what cannot be read is never served. */
export function standardIsOn (entries: readonly IntegrationEntry[], moduleCode: string): boolean {
  return entries.some((row) => row.state === 'on' && defines(row, moduleCode))
}

/** The switch the broker is given: the rows are read at every ask, so a switch the person turned counts at once, and a registry that is not up reads as off. */
export function standardSwitchOf (integrations: () => Pick<IntegrationsService, 'entries'> | undefined): StandardSwitch {
  return {
    isOn: (moduleCode) => {
      const held = integrations()
      return held !== undefined && standardIsOn(held.entries(), moduleCode)
    },
    refused: noteSwitchedOff
  }
}
