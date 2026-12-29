import { NAME_ROUTER } from '../name-router.js'

/** Puts `domains` on the integration path of the process's name router, as a run with an installed name resolver on for each has it. */
export function routeDomains (...domains: readonly string[]): void {
  NAME_ROUTER.setGroups(domains.map((key) => ({ key, rows: [{ kind: 'integration' as const, id: `resolver-${key}`, state: 'on' as const }] })))
}

/** Leaves the process's name router with no group, so that only the domains it always holds are on the integration path. */
export function routeNothing (): void {
  NAME_ROUTER.setGroups([])
}

/** Tells the process's name router, as the verifier host's is told, that `domains` (without dots) are found for a proxy; `.eth` stays on the integration path as `routeDomains('eth')` has it. `routeNothing` ends it. */
export function routeFound (...domains: readonly string[]): void {
  NAME_ROUTER.setPaths({ integration: ['eth'], engine: domains, other: 'engine', found: domains })
}

/** The `namePaths` of a verifier host's config for a run where `.eth` is on the integration path, as main sends them. */
export const ETH_PATHS = { integration: ['eth'], engine: [], other: 'engine', found: [] } as const
/** `.eth` and `.og` on the integration path, as the rows Orivon ships put them. */
export const ETH_OG_PATHS = { integration: ['eth', 'og'], engine: [], other: 'engine', found: [] } as const
/** The row `.eth` has in the host's config once the ENS package is installed: a group of one integration row. A test build's fixture names are answered ahead of it, so a unit that serves one needs the group, never an answer from the row. */
export const ETH_ROWS = [{ namespace: '.eth', handle: 'ens', name: 'ENS', reaches: false }] as const
