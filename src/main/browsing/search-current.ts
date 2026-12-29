// The search the address bar does right now: the engines the profile keeps and the default its settings name,
// put together once so the tab's Enter, the dropdown's first row, the page menu's selection search and
// `chrome.search.query` cannot disagree. `search.mode` picks the list the default comes from: Web3 (an engine that
// searches sites on `ipfs://` and ENS names) or Web2 (the https engines). Pure: what it needs from the shell arrives
// as two narrow parts.
import { ADDRESSES } from '../../protocols/address.js'
import { defaultTemplate, fillTemplate, web3EngineFor } from './search-engines.js'
import type { OpenEngine, SearchMode } from './search-engines.js'
import { defaultEngineFor, resolveSearch } from './search-resolve.js'
import type { DefaultEngine, EngineView, ResolvedSearch } from './search-resolve.js'

/** A tab loads a protocol's address from the https address it is served at, as for a typed one (./omnibox.ts); the
 * Web3 engine's template is such an address, and the tab still shows it as the protocol's own. */
const loadable = (url: string): string => ADDRESSES.servedUrl(url) ?? url

/** The settings that decide what a search goes to. */
export const SEARCH_SETTING_KEYS = ['search.engine', 'search.customUrl', 'search.mode', 'search.web3Engine'] as const
export type SearchSettingKey = typeof SEARCH_SETTING_KEYS[number]

export interface SearchSettings {
  readonly get: (key: SearchSettingKey) => string
}

export interface SearchSources {
  readonly settings: SearchSettings
  readonly searchEngines: { all: () => readonly EngineView[] }
}

/** Whether searches go to the Web3 now: the mode says so. */
export const searchesWeb3 = (settings: SearchSettings): boolean => settings.get('search.mode') === 'web3'

/** The Web3 engine searches go to now; undefined in Web2 mode, and in Web3 mode while no Web3 engine is open. */
export function web3EngineNow (settings: SearchSettings): OpenEngine | undefined {
  return searchesWeb3(settings) ? web3EngineFor(settings.get('search.web3Engine')) : undefined
}

/** The address that searches `query` with the current default, from settings alone; undefined when no engine of the mode in use is open. */
export function currentSearchUrl (settings: SearchSettings, query: string): string | undefined {
  const template = searchesWeb3(settings) ? web3EngineFor(settings.get('search.web3Engine'))?.template : defaultTemplate(settings.get('search.engine'), settings.get('search.customUrl'))
  return template === undefined ? undefined : loadable(fillTemplate(template, query))
}

/** What a search with no keyword goes to now; undefined when no engine of the mode in use is open. */
export function currentDefault (sources: SearchSources, engines: readonly EngineView[] = sources.searchEngines.all()): DefaultEngine | undefined {
  if (searchesWeb3(sources.settings)) {
    const web3 = web3EngineFor(sources.settings.get('search.web3Engine'))
    return web3 === undefined ? undefined : { id: web3.id, name: web3.label, template: web3.template }
  }
  return defaultEngineFor(sources.settings.get('search.engine'), sources.settings.get('search.customUrl'), engines)
}

/** An engine as a control that shows both modes draws it: `name` is empty for a Web2 address that is none of the engines, and the icon is absent when the engine carries none. */
export interface ModeEngine {
  readonly name: string
  readonly iconUrl?: string
}

/** What each mode searches with now, whichever mode is in use; null for a mode with no engine open. */
export function modeEngines (sources: SearchSources): { readonly web3: ModeEngine | null, readonly web2: ModeEngine | null } {
  const { settings } = sources
  const drawn = (name: string, iconUrl: string | undefined): ModeEngine => ({ name, ...(iconUrl === undefined ? {} : { iconUrl }) })
  const web3 = web3EngineFor(settings.get('search.web3Engine'))
  const engines = sources.searchEngines.all()
  const web2 = defaultEngineFor(settings.get('search.engine'), settings.get('search.customUrl'), engines)
  return {
    web3: web3 === undefined ? null : drawn(web3.label, web3.iconUrl),
    web2: web2 === undefined ? null : drawn(web2.name, engines.find((engine) => engine.id === web2.id)?.iconUrl)
  }
}

/** The name each mode's engine goes by, for a control that offers the other one; empty for a Web2 address that is none of the engines, and for a mode with no engine open. */
export function engineNames (sources: SearchSources): { readonly web3: string, readonly web2: string } {
  const { web3, web2 } = modeEngines(sources)
  return { web3: web3?.name ?? '', web2: web2?.name ?? '' }
}

/** The setting that says which mode is in use, as a switch of it reads and writes it. */
export interface SearchModeSwitch {
  readonly get: (key: 'search.mode') => SearchMode
  readonly set: (key: 'search.mode', value: SearchMode) => unknown
}

/** Puts searches in the other mode: what every switch of the mode does. */
export function toggleSearchMode (settings: SearchModeSwitch): void {
  settings.set('search.mode', settings.get('search.mode') === 'web3' ? 'web2' : 'web3')
}

export function resolveCurrent (sources: SearchSources, query: string): ResolvedSearch {
  const engines = sources.searchEngines.all()
  const resolved = resolveSearch(query, engines, currentDefault(sources, engines))
  return { ...resolved, url: resolved.url === undefined ? undefined : loadable(resolved.url) }
}
