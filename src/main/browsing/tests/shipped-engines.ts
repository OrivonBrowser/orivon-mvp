// The engines a new profile starts with, as the address bar's tests read them: the nine the search package declares, open as the registry opens them, and the four
// site engines of the file a new profile ships. A test of core may name them: it is the package's own data, never core's.
import { readFileSync } from 'node:fs'
import { SEARCH_ROWS } from '../../../packages/search/main/index.js'
import type { OpenEngine } from '../search-engines.js'
import type { EngineView } from '../search-resolve.js'

const openEngine = (row: (typeof SEARCH_ROWS)[number]): OpenEngine => ({
  id: row.rowId,
  label: row.declaration.name,
  template: row.declaration.url,
  ...(row.declaration.suggest === undefined ? {} : { suggestUrl: row.declaration.suggest }),
  ...(row.declaration.keyword === undefined ? {} : { keyword: row.declaration.keyword }),
  icon: row.icon
})

export const SHIPPED_WEB2: readonly OpenEngine[] = SEARCH_ROWS.filter((row) => row.declaration.mode !== 'web3').map(openEngine)
export const SHIPPED_WEB3: readonly OpenEngine[] = SEARCH_ROWS.filter((row) => row.declaration.mode === 'web3').map(openEngine)

/** The id of the row of a shipped engine, by the id of its declaration. */
export const rowOf = (declarationId: string): string => SEARCH_ROWS.find((row) => row.declaration.id === declarationId)?.rowId ?? `missing:${declarationId}`

/** The shipped Web2 engines as the store lists them: each holds its declared keyword. */
export const SHIPPED_VIEWS: readonly EngineView[] = SHIPPED_WEB2.map((engine): EngineView => ({ id: engine.id, name: engine.label, keyword: engine.keyword ?? '', template: engine.template, kind: 'integration', ...(engine.icon === undefined ? {} : { icon: engine.icon }) }))

interface SeedFile { readonly engines: ReadonlyArray<{ readonly id: string, readonly name: string, readonly keyword: string, readonly template: string }> }

/** The site engines a new profile starts with, from the file `resources/default-profile/site-engines.json`. */
export const SEEDS_FILE = new URL('../../../../resources/default-profile/site-engines.json', import.meta.url).pathname
export const SITE_SEEDS: readonly EngineView[] = (JSON.parse(readFileSync(SEEDS_FILE, 'utf8')) as SeedFile).engines.map((seed) => ({ ...seed, kind: 'site' as const }))
