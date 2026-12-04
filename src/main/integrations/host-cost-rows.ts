// The note a row wears while its integration's host runs in the background pool, drawn after the note the row already had.
// Pure over the registry's rows, like page-rows.ts, whose list it takes.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { PageList } from './page-rows.js'

/** The words a row wears while its integration's host runs in the background pool. */
export const hostCostWords = (costMb: number): string => `Runs in the background, about ${String(costMb)} MB`

/**
 * `list` with each row whose integration has a host in the background pool now saying so, after the note it already had. `costOf` answers by
 * principal with that host's cost in MB, or undefined when none runs in the background.
 */
export function withHostCosts (list: PageList, entries: ReadonlyArray<Pick<IntegrationEntry, 'id' | 'principal'>>, costOf: (principal: string) => number | undefined): PageList {
  const principalOf = new Map(entries.flatMap((entry) => entry.principal === undefined ? [] : [[entry.id, entry.principal] as const]))
  return {
    ...list,
    rows: list.rows.map((row) => {
      const principal = principalOf.get(row.id)
      const cost = principal === undefined ? undefined : costOf(principal)
      return cost === undefined ? row : { ...row, note: row.note === undefined ? hostCostWords(cost) : `${row.note} \u00b7 ${hostCostWords(cost)}` }
    })
  }
}
