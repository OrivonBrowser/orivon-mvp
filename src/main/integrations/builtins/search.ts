// The engines the address bar searches with, as rows of the registry. The ones Orivon ships are search integrations like any a site offers: the package
// declares them (`src/packages/search/`) and this file only describes each as a row that runs no files, so every function below reads a row's declaration and
// treats the two kinds alike. Which engine each mode searches with is chosen in Settings (`search.web3Engine`, `search.engine`, `search.mode`) by the id of its
// row; the registry's one default row is the engine of the mode in effect, and a default made in the registry is written to those settings.
import { SEARCH_ORIGIN, SEARCH_ROWS } from '../../../packages/search/main/index.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { makeDefault } from '../../../integrations/registry-edit.js'
import { claimedSchemes } from '../../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../../integrations/claimed-schemes.js'
import { isReservedOrigin } from '../../../integrations/reserved-origin.js'
import { entriesOf, searchModeOf } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { declarationHashOf } from '../../../loader/manifest/integrations.js'
import { searchUrlRejection } from '../../../loader/manifest/integration-types.js'
import { BUILTIN_PROTOCOLS } from '../../../protocols/builtin.js'
import { CUSTOM_SEARCH_ENGINE } from '../../browsing/search-engines.js'
import type { EngineSource, OpenEngine } from '../../browsing/search-engines.js'

import { isAllowedEndpoint } from '../../omnibox/suggest-fetch.js'
import { isNonPublicAddressLiteral } from '../../../broker/policy/address.js'
import { isLoopbackHost } from '../../../broker/policy/origin.js'

const KEY = 'search'

/** The rows of the engines the browser ships, as the package lists them: the Web3's first, as the Web3 is the mode a new profile searches in. Each is described as a row that runs no files (`NewBuiltIn.hosted`). */
export const searchSource = (): readonly NewBuiltIn[] => SEARCH_ROWS.map((row): NewBuiltIn => ({
  builtIn: true,
  id: row.rowId,
  type: 'search',
  key: KEY,
  name: row.declaration.name,
  icon: row.icon,
  hosted: { origin: SEARCH_ORIGIN, declaration: row.declaration, declarationHash: declarationHashOf(row.declaration) },
  installedAt: 0
}))

/** Whether an address of a scheme is one Orivon opens now: `https`, a protocol the browser has built in, or a scheme an integration serves. */
export type ServedScheme = (scheme: string) => boolean

const isBuiltInScheme = (scheme: string): boolean => BUILTIN_PROTOCOLS.some((protocol) => protocol.schemes.includes(scheme))

/** The test of a scheme over the schemes the registry's protocol rows claim now (`claimedSchemes`). */
export const servedBy = (claimed: ReadonlySet<string>): ServedScheme => (scheme) => scheme === 'https' || isBuiltInScheme(scheme) || claimed.has(scheme)

/** The test of a scheme over the rows as they are: what the address bar can open. */
export const servedOver = (entries: readonly IntegrationEntry[], revocationOf: RevocationOf): ServedScheme => servedBy(new Set(claimedSchemes(entries, revocationOf).map((claim) => claim.scheme)))

const isWeb3Row = (row: IntegrationEntry): boolean => searchModeOf(row) === 'web3'

const rowsOn = (entries: readonly IntegrationEntry[]): IntegrationEntry[] => entriesOf(entries, 'search', KEY).filter((row) => row.state === 'on')

/** What the Integrations page knows of a search row: the mode the address bar searches it in, the id Settings keeps for it (its row's), and the address it opens (`%s` where the words go) when the row names one it can search with. */
export interface SearchFacts {
  readonly mode: 'web3' | 'web2'
  readonly engine: string
  readonly address?: string
}

/** The facts of a search row, or undefined for a row of another type. */
export function searchFactsOf (row: IntegrationEntry, serves: ServedScheme): SearchFacts | undefined {
  if (row.type !== 'search') return undefined
  const address = openEngineOf(row, serves)?.template
  return { mode: isWeb3Row(row) ? 'web3' : 'web2', engine: row.id, ...(address === undefined ? {} : { address }) }
}

/** Whether a suggestion address is one the typed text may go to: https with `%s`, on a host that is not this computer or a literal private address (a name that resolves to one is refused when the request is made). */
function mayAskForSuggestions (address: string | undefined): address is string {
  if (address === undefined || !isAllowedEndpoint(address)) return false
  const { hostname } = new URL(address.split('%s').join('x'))
  return !isLoopbackHost(hostname) && !isNonPublicAddressLiteral(hostname.replace(/^\[|\]$/g, ''))
}

/** The engine a search row stands for, or undefined while its address cannot be searched with: not a search address, or of a scheme nothing serves now. */
function openEngineOf (row: IntegrationEntry, serves: ServedScheme): OpenEngine | undefined {
  const { declaration } = row
  if (declaration?.type !== 'search' || searchUrlRejection(declaration.url) !== null || !serves(declaration.url.slice(0, declaration.url.indexOf('://')))) return undefined
  return {
    id: row.id,
    label: row.name,
    template: declaration.url,
    ...(mayAskForSuggestions(declaration.suggest) ? { suggestUrl: declaration.suggest } : {}),
    ...(declaration.keyword === undefined ? {} : { keyword: declaration.keyword }),
    ...(row.icon === undefined ? {} : { icon: row.icon }),
    ...(row.origin === undefined || isReservedOrigin(row.origin) ? {} : { origin: row.origin })
  }
}

/** The engines of one mode whose rows are on, in the person's order. */
const enginesOf = (entries: readonly IntegrationEntry[], web3: boolean, serves: ServedScheme): OpenEngine[] =>
  rowsOn(entries).filter((row) => isWeb3Row(row) === web3).flatMap((row) => openEngineOf(row, serves) ?? [])

/** The Web3 engines whose rows are on, in the person's order. */
export const web3EnginesOf = (entries: readonly IntegrationEntry[], serves: ServedScheme): OpenEngine[] => enginesOf(entries, true, serves)

/** The Web2 engines whose rows are on, in the person's order. */
export const web2EnginesOf = (entries: readonly IntegrationEntry[], serves: ServedScheme): OpenEngine[] => enginesOf(entries, false, serves)

/** Where the engines open now are read from, over the rows as they are at each call. */
export const engineSourceOver = (entries: () => readonly IntegrationEntry[], revocationOf: RevocationOf): EngineSource => ({
  web2: () => web2EnginesOf(entries(), servedOver(entries(), revocationOf)),
  web3: () => web3EnginesOf(entries(), servedOver(entries(), revocationOf))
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
  return rows.find((row) => row.id === (web3 ? choices.web3Engine : choices.engine)) ?? rows[0]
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

/** What a default made in the registry writes: the id of its row, and the mode. */
export function settingsFor (row: IntegrationEntry): { readonly mode: 'web2' | 'web3', readonly key: 'search.engine' | 'search.web3Engine', readonly engine: string } {
  return isWeb3Row(row) ? { mode: 'web3', key: 'search.web3Engine', engine: row.id } : { mode: 'web2', key: 'search.engine', engine: row.id }
}

/** A text that changes when the engines open do, for a listener that only cares about those. */
export const enginesSignature = (entries: readonly IntegrationEntry[], serves: ServedScheme): string =>
  JSON.stringify([web3EnginesOf(entries, serves), web2EnginesOf(entries, serves)].map((engines) => engines.map((engine) => [engine.id, engine.label, engine.template, engine.suggestUrl ?? null, engine.keyword ?? null])))

/** The values `search.web3Engine` and `search.engine` held before an engine's choice was the id of its row: the engine's own short id. */
export interface EngineChoices {
  readonly web3Engine: string
  readonly engine: string
}

/**
 * The choices to write so that each names a row: a value with no `:` that is not the person's own address (`custom`) or empty is the id of a declaration of the
 * browser's own engines in that mode, and becomes the id of its row; one that names none becomes empty, the first engine on. A row's id and a site's engine id
 * hold a `:`, so what is already a row's is left as it is.
 */
export function migratedEngineChoices (entries: readonly IntegrationEntry[], held: EngineChoices): Partial<EngineChoices> {
  const own = (web3: boolean, value: string): string | undefined => {
    if (value === '' || value.includes(':') || (!web3 && value === CUSTOM_SEARCH_ENGINE)) return undefined
    return entriesOf(entries, 'search', KEY).find((row) => row.builtIn && row.origin !== undefined && isReservedOrigin(row.origin) && isWeb3Row(row) === web3 && row.declaration?.id === value)?.id ?? ''
  }
  const web3Engine = own(true, held.web3Engine)
  const engine = own(false, held.engine)
  return { ...(web3Engine === undefined ? {} : { web3Engine }), ...(engine === undefined ? {} : { engine }) }
}
