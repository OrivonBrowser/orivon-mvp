// The search engines the address bar can send a query to, and the one rule for turning a query into a URL. The
// lists below are what the browser ships; which of them are open, and which a site added, is the registry's, handed
// in once through `useEngineSource`. Pure: no Electron, no Node.
import { parsePrincipal } from '../../broker/policy/principal.js'

export interface SearchEngine {
  readonly id: string
  readonly label: string
  /** Typed first in the address bar, before a space, to search this engine alone. Fixed: a person cannot change it. */
  readonly keyword: string
  /** `%s` marks where the query goes. */
  readonly template: string
  /** The https address the engine answers a typed prefix at, `%s` in place of it; absent when it has no public one. */
  readonly suggestUrl?: string
}

/** An engine a site offered and the person added, from an installed search integration. It has no keyword. */
export interface InstalledSearchEngine {
  readonly id: string
  readonly label: string
  readonly template: string
  readonly suggestUrl?: string
  /** The site that offered it. */
  readonly origin: string
}

/** A Web2 engine as the lists below hold it: one the browser ships, or one a site offered. */
export type WebEngine = SearchEngine | InstalledSearchEngine

export const DEFAULT_SEARCH_ENGINE = 'duckduckgo'
/** The id under which the person's own template is used. */
export const CUSTOM_SEARCH_ENGINE = 'custom'

export const SEARCH_ENGINES: readonly SearchEngine[] = [
  { id: 'duckduckgo', label: 'DuckDuckGo', keyword: 'ddg', template: 'https://duckduckgo.com/?q=%s', suggestUrl: 'https://duckduckgo.com/ac/?q=%s&type=list' },
  { id: 'startpage', label: 'Startpage', keyword: 'sp', template: 'https://www.startpage.com/do/search?q=%s', suggestUrl: 'https://www.startpage.com/osuggestions?q=%s' },
  { id: 'brave', label: 'Brave Search', keyword: 'brave', template: 'https://search.brave.com/search?q=%s' },
  { id: 'ecosia', label: 'Ecosia', keyword: 'eco', template: 'https://www.ecosia.org/search?q=%s', suggestUrl: 'https://ac.ecosia.org/autocomplete?q=%s&type=list' },
  { id: 'qwant', label: 'Qwant', keyword: 'qw', template: 'https://www.qwant.com/?q=%s', suggestUrl: 'https://api.qwant.com/v3/suggest?q=%s' },
  { id: 'mojeek', label: 'Mojeek', keyword: 'mj', template: 'https://www.mojeek.com/search?q=%s' },
  { id: 'bing', label: 'Bing', keyword: 'bing', template: 'https://www.bing.com/search?q=%s', suggestUrl: 'https://api.bing.com/osjson.aspx?query=%s' },
  { id: 'google', label: 'Google', keyword: 'g', template: 'https://www.google.com/search?q=%s', suggestUrl: 'https://suggestqueries.google.com/complete/search?client=firefox&q=%s' }
]

/** An engine that searches the Web3: a directory of sites on `ipfs://` and ENS names, not a crawl of https pages. It has no
 * keyword and no suggestion address; its template is an address Orivon opens like any other, so it is not held to
 * `isValidSearchTemplate`'s https rule. */
export interface Web3SearchEngine {
  readonly id: string
  readonly label: string
  /** `%s` marks where the query goes. */
  readonly template: string
}

export const DEFAULT_WEB3_SEARCH_ENGINE = 'explore'

export const WEB3_SEARCH_ENGINES: readonly Web3SearchEngine[] = [
  { id: 'explore', label: 'Explore', template: 'ipfs://explore.orivonstack.eth/#/search?q=%s' }
]

/** Which list an address-bar search goes to: Web3 by default. */
export const SEARCH_MODES = ['web3', 'web2'] as const
export type SearchMode = typeof SEARCH_MODES[number]
export const DEFAULT_SEARCH_MODE: SearchMode = 'web3'

/** The most an engine's id may be: an installed engine's is its offering site's origin and its declaration's id. */
export const MAX_ENGINE_ID_LENGTH = 1100

/** The engines that are open now, in the person's order. The registry's, once it has handed them in. */
export interface EngineSource {
  readonly web2: () => readonly WebEngine[]
  readonly web3: () => readonly Web3SearchEngine[]
}

let source: EngineSource | null = null

/** Hands in where the open engines are read from; the registry does, when it is up. Returns the removal. */
export function useEngineSource (next: EngineSource): () => void {
  source = next
  return () => { if (source === next) source = null }
}

/** The Web2 engines open now: the ones the browser ships and the ones a site added, in the person's order. */
export function web2Engines (): readonly WebEngine[] {
  return source?.web2() ?? SEARCH_ENGINES
}

/** The Web3 engines open now. */
export function web3Engines (): readonly Web3SearchEngine[] {
  return source?.web3() ?? WEB3_SEARCH_ENGINES
}

/** The Web3 engine with this id; the first one open when the id is not one, and Explore when none is open. */
export function web3EngineFor (engineId: string): Web3SearchEngine {
  const open = web3Engines()
  return open.find((engine) => engine.id === engineId) ?? open[0] ?? (WEB3_SEARCH_ENGINES[0] as Web3SearchEngine)
}

/** Whether `value` has the form of an installed engine's id: its offering site's origin and its declaration's id. */
const isInstalledEngineId = (value: string): boolean => parsePrincipal(`integration:${value}`)?.kind === 'integration'

/** Whether `value` names an engine the person may choose in this mode: one open now. Before the registry is up a site's engine cannot be told from one that is gone, so a value with the form of its id passes, and one that is gone reads as the first engine open. */
export function isEngineChoice (mode: 'web2' | 'web3', value: string): boolean {
  if (mode === 'web2' && value === CUSTOM_SEARCH_ENGINE) return true
  if (source !== null) return (mode === 'web2' ? web2Engines() : web3Engines()).some((engine) => engine.id === value)
  if (mode === 'web3') return WEB3_SEARCH_ENGINES.some((engine) => engine.id === value)
  return SEARCH_ENGINES.some((engine) => engine.id === value) || isInstalledEngineId(value)
}

/** The Web2 engine with this id, among the ones open now. */
export function webEngineFor (engineId: string): WebEngine | undefined {
  return web2Engines().find((engine) => engine.id === engineId)
}

/** The address an engine answers a typed prefix at, `%s` in place of it; absent when it has none. */
export function suggestUrlFor (engineId: string): string | undefined {
  return webEngineFor(engineId)?.suggestUrl
}

const MAX_TEMPLATE_LENGTH = 2048

function isLoopbackHost (hostname: string): boolean {
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]'
}

/** Whether a person's own template may be used. It must be https (http only
 * for a loopback host, for a search engine running on this machine), carry no
 * credentials, and put the query somewhere other than the host: a query typed
 * into the address bar must never choose which server is contacted. */
export function isValidSearchTemplate (template: string): boolean {
  if (template.length > MAX_TEMPLATE_LENGTH || !template.includes('%s')) return false
  const schemeEnd = template.indexOf('://')
  if (schemeEnd === -1) return false
  const authority = template.slice(schemeEnd + 3).split(/[/?#]/, 1)[0] ?? ''
  if (authority.includes('%s')) return false
  let url: URL
  try {
    url = new URL(template.split('%s').join('x'))
  } catch {
    return false
  }
  if (url.username !== '' || url.password !== '' || url.hostname === '') return false
  return url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname))
}

/** The query as an `application/x-www-form-urlencoded` value, the encoding a
 * search box submits: a space is `+`. */
function encodeQuery (query: string): string {
  return new URLSearchParams({ q: query }).toString().slice(2)
}

/** `template` with `query` in place of `%s`. */
export function fillTemplate (template: string, query: string): string {
  return template.split('%s').join(encodeQuery(query))
}

/** The template the default choice stands for. An unknown engine, one that is not open, or `custom` with no usable template, falls
 * back to the first engine open rather than to nothing. */
export function defaultTemplate (engineId: string, customTemplate: string): string {
  let template = webEngineFor(engineId)?.template
  if (engineId === CUSTOM_SEARCH_ENGINE && isValidSearchTemplate(customTemplate)) template = customTemplate
  return template ?? web2Engines()[0]?.template ?? (SEARCH_ENGINES[0] as SearchEngine).template
}

/** The URL that searches for `query` with the default choice. */
export function searchUrlFor (engineId: string, customTemplate: string, query: string): string {
  return fillTemplate(defaultTemplate(engineId, customTemplate), query)
}
