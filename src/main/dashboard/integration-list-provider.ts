// INTEGRATION_LIST_0_1 answered by the browser itself: one record for each installed integration and built-in, with where it came
// from, the standard codes it provides and how it is doing. A core provider (`ProviderBook.add` with `core`), so no integration can
// answer the code or be asked in the browser's place; a dashboard reads it to show the person what they have.
import { fail } from '../../broker/errors.js'
import { entryProvides } from '../../integrations/dependency-graph.js'
import type { IntegrationHealth } from '../../integrations/health.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import type { CodeProvider } from '../standards/standard-router.js'

export const INTEGRATION_LIST_PROVIDER_ID = 'builtin-integration-list'

/** The most records the module's `list` answers. */
const MAX_ROWS = 512
const MAX_CODES = 64

/** One integration as a dashboard is told of it. */
export interface ListedIntegration {
  readonly id: string
  readonly type: string
  readonly name: string
  readonly origin: string | null
  readonly builtIn: boolean
  readonly codes: readonly string[]
  readonly state: string
  readonly health: string
  readonly healthReason: string | null
}

export interface IntegrationListSource {
  readonly entries: () => readonly IntegrationEntry[]
  readonly healthOf: (entry: IntegrationEntry) => IntegrationHealth
}

/** The rows of the registry grouped by integration, in the person's order: a declaration with several keys is one record. */
export function listIntegrations (source: IntegrationListSource): readonly ListedIntegration[] {
  const seen = new Map<string, IntegrationEntry[]>()
  // A widget is told of by WIDGETS_0_1, not as a dashboard.
  for (const entry of source.entries()) if (entry.widget === undefined) seen.set(entry.id, [...(seen.get(entry.id) ?? []), entry])
  const listed: ListedIntegration[] = []
  for (const rows of seen.values()) {
    const first = rows[0]
    if (first === undefined) continue
    const health = source.healthOf(first)
    listed.push({
      id: first.id,
      type: first.type,
      name: first.name,
      origin: first.origin ?? null,
      builtIn: first.builtIn,
      codes: [...new Set(entryProvides(first))].slice(0, MAX_CODES),
      state: rows.some((row) => row.state === 'on') ? 'on' : first.state,
      health: health.status,
      healthReason: 'reason' in health && health.reason !== undefined ? health.reason.slice(0, 200) : null
    })
  }
  return listed.slice(0, MAX_ROWS)
}

export function createIntegrationListProvider (source: IntegrationListSource): CodeProvider {
  return {
    id: INTEGRATION_LIST_PROVIDER_ID,
    name: 'Your browser',
    where: 'this computer',
    codes: ['INTEGRATION_LIST_0_1'],
    async call (_code, fn) {
      if (fn !== 'list') throw fail('unavailable', 'no provider can answer this call now')
      return listIntegrations(source)
    }
  }
}
