// The Web3 Score providers the registry lists, as they are asked: each row of the type that is on, in the person's order, with the address its results are read from.
// A provider is any row of the type, whether the person added it or the build's list of packets did; the build ships no row of its own for one.
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { ScoreSource } from '../../../trust/score-mix.js'
import { isListedOrigin } from '../listed-origins.js'
import type { ListedNames } from '../listed-origins.js'

/**
 * Resolves once the pre-install is no longer trying to add a Web3 Score provider the build carries, or after a bound, whichever comes first; never rejects. A lookup that reads the providers
 * waits on it first, so a provider that joins while the lookup begins is counted (`../../preinstalled/joining.ts`).
 */
export type Joined = () => Promise<void>

/** The key of the one list of Web3 Score providers: the type's own name. */
export const SCORE_KEY = 'web3-score'

/** Where a row's results are published: the address its declaration names. */
const addressOf = (row: IntegrationEntry): string | undefined => row.declaration?.type === 'web3-score' ? row.declaration.address : undefined

/**
 * The providers to ask, in the person's order. A row that asks (an ordered group's third state) is not asked: a lookup about every page cannot wait for an answer.
 * `listed` says whether the build's list pairs an origin with a package it carries, which marks the source (`ScoreSource.listed`).
 */
export function scoreSourcesOf (entries: readonly IntegrationEntry[], listed: (origin: string) => boolean = () => false): ScoreSource[] {
  return entriesOf(entries, 'web3-score', SCORE_KEY).flatMap((row) => {
    const address = addressOf(row)
    return row.state === 'on' && address !== undefined ? [{ id: row.id, name: row.name, address, ...(row.origin !== undefined && listed(row.origin) ? { listed: true as const } : {}) }] : []
  })
}

/** The providers to ask, from a registry that may not have started. */
export const scoreSourcesFrom = (integrations: { readonly entries: () => readonly IntegrationEntry[] } | undefined, names?: ListedNames): ScoreSource[] =>
  integrations === undefined ? [] : scoreSourcesOf(integrations.entries(), (origin) => isListedOrigin(names, origin))

/**
 * The providers to ask: the registry's list, or, in a private session that started over a retired setting, the list that
 * setting names (the session's registry is a copy it cannot change).
 */
export interface ScoreSources {
  readonly list: () => ScoreSource[]
  readonly override: (sources: ScoreSource[] | undefined) => void
  /** What a lookup waits on before it reads `list`: the pre-install's try of a provider's packet, when one is in hand. Nothing to wait for in a build whose install has not published it. */
  readonly joined: Joined
}

/** `names` is how the build's list is read, once the install that holds it exists. */
export function createScoreSources (integrations: () => { readonly entries: () => readonly IntegrationEntry[] } | undefined, names: () => ListedNames | undefined = () => undefined, joined: () => Joined | undefined = () => undefined): ScoreSources {
  let overridden: ScoreSource[] | undefined
  return { list: () => overridden ?? scoreSourcesFrom(integrations(), names()), override: (sources) => { overridden = sources }, joined: async () => { await joined()?.() } }
}
