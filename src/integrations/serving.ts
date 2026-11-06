// Which rows of the registry serve a code: the one rule the Integrations page lists a group by, an integration's page names
// who answers its uses by, and the health of a row that needs a code reads. It is the router's: a row that is on and
// provides a code that `satisfiesCode` accepts, so a node of `ETH_NET_0_1` serves a read of `ETH_NET_0_1_READONLY`.

import { satisfiesCode } from '../broker/policy/standard-code.js'
import { entryProvides } from './dependency-graph.js'
import type { IntegrationEntry } from './registry-model.js'

/** What the router passes over although a row is on: what Orivon turned off, and a hosted row that keeps failing. */
export interface ServingFilter {
  readonly revoked?: (entry: IntegrationEntry) => boolean
  readonly skipped?: (entry: IntegrationEntry) => boolean
}

/** The stored rows that serve `code` now, in the person's order, a row of two keys once for each key. */
export function servingRows (entries: readonly IntegrationEntry[], code: string, filter: ServingFilter = {}): IntegrationEntry[] {
  return entries
    .filter((row) => row.state === 'on' && filter.revoked?.(row) !== true && filter.skipped?.(row) !== true && entryProvides(row).some((provided) => satisfiesCode(provided, code)))
    .map((row, at) => ({ row, at }))
    .sort((a, b) => a.row.order - b.row.order || a.at - b.at)
    .map(({ row }) => row)
}

/** The first row of each integration, which is one integration however many keys it is stored under. */
export function onePerIntegration (rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const seen = new Set<string>()
  return rows.filter((row) => {
    if (seen.has(row.id)) return false
    seen.add(row.id)
    return true
  })
}
