// The search engines the address bar can send a query to, and the one rule for turning a query into a URL. Which engines are open, and in which mode
// each searches, is the registry's, handed in once through `useEngineSource`: the engines the browser ships and the ones a site added are search
// integrations, and nothing here tells one from the other. With no engine open nothing is searched. Pure: no Electron, no Node.
import { parsePrincipal } from '../../broker/policy/principal.js'
import { queryChoosesServer } from '../../loader/manifest/integration-types.js'

/** An engine of a search integration whose row is on: the browser's own or a site's, read from the same declaration. */
export interface OpenEngine {
  /** The id of its registry row. */
  readonly id: string
  readonly label: string
  /** `%s` marks where the query goes. An address Orivon opens like any other: https, or the scheme of a protocol. */
  readonly template: string
  /** The https address the engine answers a typed prefix at, `%s` in place of it; absent when it has none a typed prefix may go to. */
  readonly suggestUrl?: string
  /** What its declaration asks to be typed before a query. The store decides whether it takes effect: a keyword another engine holds is not this engine's. */
  readonly keyword?: string
  /** The icon the engine's own files carry, vetted by main and handed over as a `data:` URL; absent when it has none or the file fails. */
  readonly iconUrl?: string
  /** The site that offered it. */
  readonly origin?: string
}

/** The id under which the person's own template is used. */
export const CUSTOM_SEARCH_ENGINE = 'custom'

/** Which list an address-bar search goes to: Web3 by default. */
export const SEARCH_MODES = ['web3', 'web2'] as const
export type SearchMode = typeof SEARCH_MODES[number]
export const DEFAULT_SEARCH_MODE: SearchMode = 'web3'

/** The most an engine's id may be: an installed engine's is its offering site's origin and its declaration's id. */
export const MAX_ENGINE_ID_LENGTH = 1100

/** The engines that are open now, in the person's order. The registry's, once it has handed them in. */
export interface EngineSource {
  readonly web2: () => readonly OpenEngine[]
  readonly web3: () => readonly OpenEngine[]
}

let source: EngineSource | null = null

/** Hands in where the open engines are read from; the registry does, when it is up. Returns the removal. */
export function useEngineSource (next: EngineSource): () => void {
  source = next
  return () => { if (source === next) source = null }
}

/** The Web2 engines open now, in the person's order; none before the registry is up. */
export function web2Engines (): readonly OpenEngine[] {
  return source?.web2() ?? []
}

/** The Web3 engines open now. */
export function web3Engines (): readonly OpenEngine[] {
  return source?.web3() ?? []
}

/** The Web3 engine with this id; the first one open when the id is not one; undefined when none is open. */
export function web3EngineFor (engineId: string): OpenEngine | undefined {
  const open = web3Engines()
  return open.find((engine) => engine.id === engineId) ?? open[0]
}

/** What an engine's id looks like before the registry is up: a row the browser ships, or a site's (its offering origin and its declaration's id). */
const BUILT_IN_ENGINE_ID = /^builtin:[a-z0-9][a-z0-9-]{0,79}$/
/** What a profile written before the engines were rows kept: the engine's own short id. */
const SHORT_ENGINE_ID = /^[a-z0-9][a-z0-9-]{0,63}$/
const isEngineId = (value: string): boolean => BUILT_IN_ENGINE_ID.test(value) || parsePrincipal(`integration:${value}`)?.kind === 'integration'

/**
 * Whether `value` names an engine the person may choose in this mode: a row's id (an engine whose row is off keeps being the choice, and is the default again
 * when its row is on), the person's own address, or nothing (the first engine open). Before the registry is up the short id an older profile kept passes too
 * (the start rewrites it to its row's id). A choice that names no engine open reads as the first engine open.
 */
export function isEngineChoice (mode: 'web2' | 'web3', value: string): boolean {
  if (value === '') return true
  if (mode === 'web2' && value === CUSTOM_SEARCH_ENGINE) return true
  if (isEngineId(value)) return true
  return source === null && SHORT_ENGINE_ID.test(value)
}

/** The Web2 engine with this id, among the ones open now. */
export function webEngineFor (engineId: string): OpenEngine | undefined {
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
  if (queryChoosesServer(template)) return false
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
 * back to the first engine open; with none open there is none. */
export function defaultTemplate (engineId: string, customTemplate: string): string | undefined {
  let template = webEngineFor(engineId)?.template
  if (engineId === CUSTOM_SEARCH_ENGINE && isValidSearchTemplate(customTemplate)) template = customTemplate
  return template ?? web2Engines()[0]?.template
}

/** The URL that searches for `query` with the default choice, or undefined when no engine is open to search with. */
export function searchUrlFor (engineId: string, customTemplate: string, query: string): string | undefined {
  const template = defaultTemplate(engineId, customTemplate)
  return template === undefined ? undefined : fillTemplate(template, query)
}
