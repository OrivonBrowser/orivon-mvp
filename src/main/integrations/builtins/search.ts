// The engines the address bar searches with, as rows of the registry: the ones Orivon ships and the ones a site offered
// and the person added. Which engine each mode searches with is chosen in Settings (`search.web3Engine`,
// `search.engine`, `search.mode`); the registry's one default row is the engine of the mode in effect, and a default made
// in the registry is written to those settings.
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { makeDefault } from '../../../integrations/registry-edit.js'
import { entriesOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { CUSTOM_SEARCH_ENGINE, SEARCH_ENGINES, WEB3_SEARCH_ENGINES, isValidSearchTemplate } from '../../browsing/search-engines.js'
import type { EngineSource, InstalledSearchEngine, Web3SearchEngine, WebEngine } from '../../browsing/search-engines.js'

import { isAllowedEndpoint } from '../../omnibox/suggest-fetch.js'
import { isNonPublicAddressLiteral } from '../../../broker/policy/address.js'
import { isLoopbackHost } from '../../../broker/policy/origin.js'

const KEY = 'search'
const WEB2_PREFIX = 'builtin:search-'
const WEB3_PREFIX = 'builtin:search-web3-'

/** The rows of the Web3 engines come first, as the Web3 is the mode a new profile searches in. */
export const searchSource = (): readonly NewBuiltIn[] => [
  ...WEB3_SEARCH_ENGINES.map((engine): NewBuiltIn => ({ builtIn: true, id: `${WEB3_PREFIX}${engine.id}`, type: 'search', key: KEY, name: engine.label, installedAt: 0 })),
  ...SEARCH_ENGINES.map((engine): NewBuiltIn => ({ builtIn: true, id: `${WEB2_PREFIX}${engine.id}`, type: 'search', key: KEY, name: engine.label, installedAt: 0 }))
]

const isWeb3Row = (row: IntegrationEntry): boolean => row.builtIn && row.id.startsWith(WEB3_PREFIX)

/** The id Settings keeps for the engine a row stands for: the engine's own for a built-in, the row's for an installed one. */
const engineIdOf = (row: IntegrationEntry): string => row.builtIn ? row.id.slice(isWeb3Row(row) ? WEB3_PREFIX.length : WEB2_PREFIX.length) : row.id

const rowsOn = (entries: readonly IntegrationEntry[]): IntegrationEntry[] => entriesOf(entries, 'search', KEY).filter((row) => row.state === 'on')

/** What the Integrations page knows of a search row: the mode the address bar searches it in, the id Settings keeps for it, and the address it opens (`%s` where the words go) when the row names one it can search with. */
export interface SearchFacts {
  readonly mode: 'web3' | 'web2'
  readonly engine: string
  readonly address?: string
}

/** The facts of a search row, or undefined for a row of another type. */
export function searchFactsOf (row: IntegrationEntry): SearchFacts | undefined {
  if (row.type !== 'search') return undefined
  const web3 = isWeb3Row(row)
  const engine = engineIdOf(row)
  const address = web3
    ? WEB3_SEARCH_ENGINES.find((each) => each.id === engine)?.template
    : row.builtIn ? SEARCH_ENGINES.find((each) => each.id === engine)?.template : installedEngine(row)?.template
  return { mode: web3 ? 'web3' : 'web2', engine, ...(address === undefined ? {} : { address }) }
}

/** The Web3 engines whose rows are on, in the person's order. */
export function web3EnginesOf (entries: readonly IntegrationEntry[]): Web3SearchEngine[] {
  return rowsOn(entries).filter(isWeb3Row).flatMap((row) => WEB3_SEARCH_ENGINES.filter((engine) => engine.id === engineIdOf(row)))
}

function installedEngine (row: IntegrationEntry): InstalledSearchEngine | undefined {
  const { declaration } = row
  if (declaration?.type !== 'search' || row.origin === undefined || !isValidSearchTemplate(declaration.url)) return undefined
  return { id: row.id, label: row.name, template: declaration.url, origin: row.origin, ...(mayAskForSuggestions(declaration.suggest) ? { suggestUrl: declaration.suggest } : {}) }
}

/** Whether a site's suggestion address is one the typed text may go to: https with `%s`, on a host that is not this computer or a literal private address (a name that resolves to one is refused when the request is made). */
function mayAskForSuggestions (address: string | undefined): address is string {
  if (address === undefined || !isAllowedEndpoint(address)) return false
  const { hostname } = new URL(address.split('%s').join('x'))
  return !isLoopbackHost(hostname) && !isNonPublicAddressLiteral(hostname.replace(/^\[|\]$/g, ''))
}

/** The Web2 engines whose rows are on, in the person's order: Orivon's own, and a site's whose address can still be searched with. */
export function web2EnginesOf (entries: readonly IntegrationEntry[]): WebEngine[] {
  return rowsOn(entries).filter((row) => !isWeb3Row(row)).flatMap((row): WebEngine[] => {
    if (row.builtIn) return SEARCH_ENGINES.filter((engine) => engine.id === engineIdOf(row))
    const engine = installedEngine(row)
    return engine === undefined ? [] : [engine]
  })
}

/** Where the engines open now are read from, over the rows as they are at each call. */
export const engineSourceOver = (entries: () => readonly IntegrationEntry[]): EngineSource => ({
  web2: () => web2EnginesOf(entries()),
  web3: () => web3EnginesOf(entries())
})

/** The choices Settings holds that decide the default row. */
export interface SearchChoices {
  readonly mode: unknown
  readonly web3Engine: unknown
  readonly engine: unknown
}

/** The row the settings name: the engine of the mode in effect, or the first one open when the setting names none. None when Web2 is searched at the person's own address. */
export function chosenRow (entries: readonly IntegrationEntry[], choices: SearchChoices): IntegrationEntry | undefined {
  const web3 = choices.mode !== 'web2'
  if (!web3 && choices.engine === CUSTOM_SEARCH_ENGINE) return undefined
  const rows = rowsOn(entries).filter((row) => isWeb3Row(row) === web3)
  return rows.find((row) => engineIdOf(row) === (web3 ? choices.web3Engine : choices.engine)) ?? rows[0]
}

/** Makes the row the settings name the default, so the registry shows what the address bar does. */
export function followSearch (choices: SearchChoices): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    const row = chosenRow(entries, choices)
    if (row === undefined || row.isDefault === true) return { ok: true, entries }
    return makeDefault(entries, { id: row.id, key: row.key })
  }
}

/** The default row of the search group. */
const defaultRow = (entries: readonly IntegrationEntry[]): IntegrationEntry | undefined => entriesOf(entries, 'search', KEY).find((row) => row.isDefault === true)

/**
 * The row the person made the default in the registry since `seen` (the default row's id when it was last read), or none.
 * The default moving off a row that is gone or off is the group settling, not a choice.
 */
export function chosenInRegistry (entries: readonly IntegrationEntry[], seen: string | undefined): IntegrationEntry | undefined {
  const now = defaultRow(entries)
  if (now === undefined || seen === undefined || now.id === seen || now.state !== 'on') return undefined
  return entriesOf(entries, 'search', KEY).find((row) => row.id === seen)?.state === 'on' ? now : undefined
}

/** The id of the default row, to be handed back as `seen`. */
export const defaultRowId = (entries: readonly IntegrationEntry[]): string | undefined => defaultRow(entries)?.id

/** What a default made in the registry writes: the engine of its mode, and that mode. */
export function settingsFor (row: IntegrationEntry): { readonly mode: 'web2' | 'web3', readonly key: 'search.engine' | 'search.web3Engine', readonly engine: string } {
  return isWeb3Row(row) ? { mode: 'web3', key: 'search.web3Engine', engine: engineIdOf(row) } : { mode: 'web2', key: 'search.engine', engine: engineIdOf(row) }
}

/** A text that changes when the engines open do, for a listener that only cares about those. */
export const enginesSignature = (entries: readonly IntegrationEntry[]): string =>
  JSON.stringify([web3EnginesOf(entries).map((engine) => engine.id), web2EnginesOf(entries).map((engine) => [engine.id, engine.label, engine.template, engine.suggestUrl ?? null])])
