// The Web3 Score providers the browser ships, described as rows of the registry from what the components package declares, and the providers the registry
// lists as they are asked: each row of the type that is on, in the person's order, with the address its results are read from.
import { COMPONENTS_ORIGIN, SCORE_PROVIDER_ROWS } from '../../../packages/components/main/index.js'
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { isReservedOrigin } from '../../../integrations/reserved-origin.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

/** The key of the one list of Web3 Score providers: the type's own name. */
export const SCORE_KEY = 'web3-score'

/** Each shipped provider is a row that is its declaration alone (`NewBuiltIn.hosted` with no files): its principal, origin and declaration are an installed provider's. */
export const scoresSource = (): readonly NewBuiltIn[] => SCORE_PROVIDER_ROWS.map(({ rowId, declaration }) => ({
  builtIn: true,
  id: rowId,
  type: 'web3-score',
  key: SCORE_KEY,
  name: declaration.name,
  hosted: { origin: COMPONENTS_ORIGIN, declaration, declarationHash: declarationHashOf(declaration) },
  installedAt: 0
}))

/** Whether the browser's own files serve the row: a row served from the name the browser reserves for its own integrations is the browser's, and no site can hold that name. */
export const isOwnRow = (row: Pick<IntegrationEntry, 'origin'>): boolean => row.origin !== undefined && isReservedOrigin(row.origin)

/** Where a row's results are published: the address its declaration names. */
const addressOf = (row: IntegrationEntry): string | undefined => row.declaration?.type === 'web3-score' ? row.declaration.address : undefined

/** The providers to ask, in the person's order. A row that asks (an ordered group's third state) is not asked: a lookup about every page cannot wait for an answer. */
export function scoreSourcesOf (entries: readonly IntegrationEntry[]): ScoreSource[] {
  return entriesOf(entries, 'web3-score', SCORE_KEY).flatMap((row) => {
    const address = addressOf(row)
    return row.state === 'on' && address !== undefined ? [{ id: row.id, name: row.name, address, ...(isOwnRow(row) ? { own: true as const } : {}) }] : []
  })
}

/** The providers to ask, from a registry that may not have started. */
export const scoreSourcesFrom = (integrations: { readonly entries: () => readonly IntegrationEntry[] } | undefined): ScoreSource[] => integrations === undefined ? [] : scoreSourcesOf(integrations.entries())

/**
 * The providers to ask: the registry's list, or, in a private session that started over a retired setting, the list that
 * setting names (the session's registry is a copy it cannot change).
 */
export interface ScoreSources {
  readonly list: () => ScoreSource[]
  readonly override: (sources: ScoreSource[] | undefined) => void
}

export function createScoreSources (integrations: () => { readonly entries: () => readonly IntegrationEntry[] } | undefined): ScoreSources {
  let overridden: ScoreSource[] | undefined
  return { list: () => overridden ?? scoreSourcesFrom(integrations()), override: (sources) => { overridden = sources } }
}
