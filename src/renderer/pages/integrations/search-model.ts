// What the Search page shows, with no DOM: the two panels (the Web3's engines and the Web2's), the engine each mode searches with, which
// panel is in use, and the path of an address-bar search. The engines are the registry's search rows (`IntegrationRow.search` says which
// mode and which id Settings keeps for each); which one each mode uses, and the mode, are Settings' `search.*` values, so this page, Settings'
// Search section and the address bar's button read the same four values. Pure over both.
import { healthWords, turnedOffWords } from './model.js'
import { searchPath } from './path-model.js'
import type { RequestPath } from './path-model.js'
import type { IntegrationRow } from './types.js'

export type SearchMode = 'web3' | 'web2'

/** The settings the page reads and writes. */
export const SEARCH_KEYS = ['search.mode', 'search.web3Engine', 'search.engine', 'search.customUrl'] as const
export type SearchKey = typeof SEARCH_KEYS[number]

/** The values of those settings as main holds them: unknown until read. */
export interface SearchValues {
  readonly mode: unknown
  readonly web3Engine: unknown
  readonly engine: unknown
  readonly customUrl: unknown
}

/** The id `search.engine` holds when the Web2 search goes to the person's own address. A copy of main's `CUSTOM_SEARCH_ENGINE`, held equal by a unit test. */
export const CUSTOM_ENGINE = 'custom'

/** The words under the field of the person's own address. */
export const CUSTOM_HELP = 'It must start with https:// and have %s where your words go.'

export const MODES: readonly SearchMode[] = ['web3', 'web2']
export const MODE_NAME: Readonly<Record<SearchMode, string>> = { web3: 'Web3', web2: 'Web2' }
const SUB: Readonly<Record<SearchMode, string>> = { web3: 'Sites on IPFS with ENS names.', web2: 'Ordinary search engines.' }

/** The mode the address bar searches in: Web3 unless the setting says Web2, as main reads it. */
export const modeOf = (values: Pick<SearchValues, 'mode'>): SearchMode => values.mode === 'web2' ? 'web2' : 'web3'

/** The words of the field that the person's own address is not an address a search can go to, or null when it is one or the field is empty. */
export function customAddressProblem (text: string): string | null {
  const address = text.trim()
  if (address === '') return null
  if (address.length > 2048) return 'It is too long.'
  let url: URL
  try {
    url = new URL(address.split('%s').join('x'))
  } catch {
    return 'It must start with https://'
  }
  const loopback = url.hostname === 'localhost' || url.hostname === '127.0.0.1' || url.hostname === '[::1]'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) return 'It must start with https://'
  if (!address.includes('%s')) return 'It needs %s where your words go.'
  const authority = address.slice(address.indexOf('://') + 3).split(/[/?#]/, 1)[0] ?? ''
  if (authority.includes('%s')) return '%s cannot be part of the site name.'
  if (url.username !== '' || url.password !== '') return 'It cannot hold a name or a password.'
  return null
}

/** The engine each mode searches with while none of its engines is on: the first the browser ships. Copies of main's `WEB3_SEARCH_ENGINES[0]` and `SEARCH_ENGINES[0]`, held equal by a unit test. */
export const FALLBACK_ENGINE: Readonly<Record<SearchMode, string>> = { web3: 'explore', web2: 'duckduckgo' }

const rowsOfMode = (rows: readonly IntegrationRow[], mode: SearchMode): IntegrationRow[] => rows.filter((row) => row.type === 'search' && row.search?.mode === mode)

/** Whether the engine can be chosen: it is on, and Orivon has not turned it off. */
export const isOpen = (row: IntegrationRow): boolean => row.state === 'on' && row.turnedOff === undefined

/** The row a mode searches with: the one its setting names while that is on, else the first that is on; none when none is. */
export function engineRowOf (rows: readonly IntegrationRow[], mode: SearchMode, setting: unknown): IntegrationRow | undefined {
  const open = rowsOfMode(rows, mode).filter(isOpen)
  return open.find((row) => row.search?.engine === setting) ?? open[0]
}

/** The row of the engine the address bar searches with while no engine of the mode is on. */
const fallbackRowOf = (rows: readonly IntegrationRow[], mode: SearchMode): IntegrationRow | undefined => rowsOfMode(rows, mode).find((row) => row.search?.engine === FALLBACK_ENGINE[mode])

/** The scheme and host an address opens, `%s` aside. */
function placeOf (address: string | undefined): { readonly scheme: string, readonly host: string } | undefined {
  if (address === undefined) return undefined
  try {
    const url = new URL(address.split('%s').join('x'))
    return { scheme: url.protocol, host: url.host }
  } catch {
    return undefined
  }
}

/** The small line under an engine's name: where it searches, and for a site's engine, which site offered it. */
export function engineSmall (row: IntegrationRow): string {
  const place = placeOf(row.search?.address)
  if (row.search?.mode === 'web3') return place === undefined ? '' : `Searches ${place.scheme}//${place.host}`
  const host = place?.host.replace(/^www\./, '') ?? ''
  if (row.builtIn || row.site === undefined) return host
  return host === row.site || host === '' ? `from ${row.site}` : `${host} · from ${row.site}`
}

/** What the row says apart from where it searches: why Orivon turned it off, or what is wrong with it. Nothing while it works or is simply off. */
export function engineProblem (row: IntegrationRow): string | undefined {
  if (row.turnedOff !== undefined) return turnedOffWords(row.turnedOff)
  const { status } = row.health
  return status === 'failing' || status === 'needs-setup' || status === 'needs-ok' ? healthWords(row.health) : undefined
}

export interface EngineOption {
  readonly kind: 'row'
  readonly row: IntegrationRow
  /** The mode's default: the engine its setting names, or the first one on. */
  readonly chosen: boolean
  readonly open: boolean
  readonly small: string
  readonly problem: string | undefined
}

/** The person's own address, the last choice of the Web2 panel. */
export interface CustomOption {
  readonly kind: 'custom'
  readonly chosen: boolean
  readonly url: string
}

export interface EnginePanel {
  readonly mode: SearchMode
  readonly title: string
  readonly sub: string
  /** The mode in use is lit and says so; the other says when it is used. */
  readonly used: boolean
  readonly status: string
  readonly options: readonly (EngineOption | CustomOption)[]
}

export interface SearchPage {
  readonly mode: SearchMode
  readonly panels: readonly EnginePanel[]
  readonly path: RequestPath
}

function panelOf (rows: readonly IntegrationRow[], mode: SearchMode, values: SearchValues): EnginePanel {
  const custom = mode === 'web2' && values.engine === CUSTOM_ENGINE
  const chosen = custom ? undefined : engineRowOf(rows, mode, mode === 'web3' ? values.web3Engine : values.engine)
  const options: Array<EngineOption | CustomOption> = rowsOfMode(rows, mode).map((row): EngineOption => ({
    kind: 'row', row, chosen: row.id === chosen?.id, open: isOpen(row), small: engineSmall(row), problem: engineProblem(row)
  }))
  if (mode === 'web2') options.push({ kind: 'custom', chosen: custom, url: typeof values.customUrl === 'string' ? values.customUrl : '' })
  const used = modeOf(values) === mode
  return { mode, title: `${MODE_NAME[mode]} search`, sub: SUB[mode], used, status: used ? 'Used now' : `Used when you switch to ${MODE_NAME[mode]}`, options }
}

/** The path of a search with what Settings holds: the engine of the mode in use, and the address it opens. A person's own address that cannot be used leaves the first Web2 engine on to search in its place, and a mode with no engine on leaves the shipped one (`FALLBACK_ENGINE`), as main does. */
function pathOf (rows: readonly IntegrationRow[], values: SearchValues): RequestPath {
  const mode = modeOf(values)
  if (mode === 'web2' && values.engine === CUSTOM_ENGINE) {
    const url = typeof values.customUrl === 'string' ? values.customUrl.trim() : ''
    const usable = url !== '' && customAddressProblem(url) === null
    const instead = (engineRowOf(rows, 'web2', undefined) ?? fallbackRowOf(rows, 'web2'))?.name
    return searchPath({ mode, engine: { kind: 'custom' }, address: usable ? url : undefined, ...(instead === undefined ? {} : { instead }) })
  }
  const row = engineRowOf(rows, mode, mode === 'web3' ? values.web3Engine : values.engine)
  const fallback = row === undefined ? fallbackRowOf(rows, mode) : undefined
  return searchPath({ mode, engine: row === undefined ? undefined : { kind: 'row', row }, address: row?.search?.address, ...(fallback === undefined ? {} : { fallback }) })
}

/** The page for the registry's rows and the settings now. */
export function searchPage (rows: readonly IntegrationRow[], values: SearchValues): SearchPage {
  return { mode: modeOf(values), panels: MODES.map((mode) => panelOf(rows, mode, values)), path: pathOf(rows, values) }
}
