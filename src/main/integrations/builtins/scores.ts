// The Web3 Score provider Orivon ships, and the providers the registry lists as they are asked: each row of the type that is
// on, in the person's order, with the address its results are read from.
import type { NewBuiltIn } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { ScoreSource } from '../../../trust/score-mix.js'

export const ATTILA_ID = 'builtin:attila'
/** The key of the one list of Web3 Score providers: the type's own name. */
export const SCORE_KEY = 'web3-score'
/** Where the official provider publishes. */
export const ATTILA_ADDRESS = 'ipfs://attila.orivonstack.eth/score'

export const scoresSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: ATTILA_ID, type: 'web3-score', key: SCORE_KEY, name: 'Attila', provides: ['WEB3_SCORE_0_1'], installedAt: 0 }
]

/** Where a row's results are published: the built-in's own address, or the address its pinned declaration names. */
function addressOf (row: IntegrationEntry): string | undefined {
  if (row.builtIn) return row.id === ATTILA_ID ? ATTILA_ADDRESS : undefined
  return row.declaration?.type === 'web3-score' ? row.declaration.address : undefined
}

/** The providers to ask, in the person's order. A row that asks (an ordered group's third state) is not asked: a lookup about every page cannot wait for an answer. */
export function scoreSourcesOf (entries: readonly IntegrationEntry[]): ScoreSource[] {
  return entriesOf(entries, 'web3-score', SCORE_KEY).flatMap((row) => {
    const address = addressOf(row)
    return row.state === 'on' && address !== undefined ? [{ id: row.id, name: row.name, address }] : []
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
