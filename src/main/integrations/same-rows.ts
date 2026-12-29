// Whether two readings of the registry hold the same rows: what decides that a change is one.
import { findEntry } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

/** Whether two lists hold the same rows, field for field. */
export const sameEntries = (a: readonly IntegrationEntry[], b: readonly IntegrationEntry[]): boolean => a === b || JSON.stringify(a) === JSON.stringify(b)

/** Whether a change left the same rows, each with the same answer to the private-windows switch. */
export function sameRows (before: readonly IntegrationEntry[], after: readonly IntegrationEntry[]): boolean {
  return before.length === after.length && before.every((entry) => findEntry(after, entry)?.privateWindows === entry.privateWindows)
}
