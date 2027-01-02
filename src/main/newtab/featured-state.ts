// What a profile chose about the featured apps of the new tab: the dock and the Home grid as the person arranged them, the apps they hid, and the
// app a new profile was given first. Pure functions over a plain value; `featured-store.ts` keeps it on disk. An app is named
// by its key: an app's id, or the full address of any other app.

/** One app, or a folder of them. */
export type FeaturedItem = { readonly app: string } | { readonly name: string, readonly apps: readonly string[] }

/** What the person arranged, and the new tab draws. A place on Home counts columns from the middle of the window, so x may be negative. */
export interface FeaturedArrangement {
  /** Null while the person never changed anything: the page then shows the dock the build ships. */
  readonly dock: readonly FeaturedItem[] | null
  readonly home: ReadonlyArray<FeaturedItem & { readonly x: number, readonly y: number }>
  readonly hidden: readonly string[]
}

export interface FeaturedState extends FeaturedArrangement {
  /** The app this profile was given first; it stays named here after the person took it out of their dock. */
  readonly newcomerPin: string | null
  /** What to call that app when it is not among the shipped entries; null shows the key. */
  readonly newcomerName: string | null
  /** An app was given once. None is ever given again. */
  readonly given: boolean
}

export const EMPTY_STATE: FeaturedState = { newcomerPin: null, newcomerName: null, given: false, dock: null, home: [], hidden: [] }

const FILE_VERSION = 1
const MAX_KEY_LENGTH = 2048
const MAX_KEYS = 500
/** More than any window shows; a page that sends more keeps the first. */
const MAX_DOCK = 40
const MAX_HOME = 300
const MAX_FOLDER = 100
const MAX_PLACE = 200
const MAX_NAME_LENGTH = 40
const SLUG = /^[a-z0-9-]{1,63}$/
const ORIVON_NAME = /^ipfs:\/\/([a-z0-9-]{1,63})\.orivonstack\.eth\/?$/

/** The key for an app id or address; null for text that is neither (an address that is not `ipfs://` or `https://`, say), which no tile could open safely. */
export function appKey (appIdOrUrl: string): string | null {
  const text = appIdOrUrl.trim().toLowerCase()
  if (SLUG.test(text)) return text
  const label = ORIVON_NAME.exec(text)?.[1]
  if (label !== undefined) return label
  if (text.length > MAX_KEY_LENGTH) return null
  try {
    const url = new URL(text)
    return url.protocol === 'ipfs:' || url.protocol === 'https:' ? url.href : null
  } catch {
    return null
  }
}

/** A name to show: printable text of a modest length, else null. */
function displayName (name: unknown): string | null {
  if (typeof name !== 'string') return null
  const text = name.replace(/\p{C}/gu, '').trim()
  return text === '' || text.length > MAX_NAME_LENGTH ? null : text
}

/** Gives the profile its first app, at the start of its dock. Does nothing once one was given, whether the person kept it or removed it, or for text that is no app. */
export function giveNewcomerPin (state: FeaturedState, appIdOrUrl: string, name?: string): FeaturedState {
  const key = appKey(appIdOrUrl)
  if (key === null || state.given) return state
  const dock = state.dock === null ? null : [{ app: key }, ...state.dock.filter((item) => !('app' in item) || item.app !== key)]
  return { ...state, newcomerPin: key, newcomerName: displayName(name), given: true, dock }
}

const listOf = (value: unknown): readonly unknown[] => Array.isArray(value) ? value as unknown[] : []

function keysOf (value: unknown, most: number): string[] {
  const keys = listOf(value).filter((item): item is string => typeof item === 'string' && appKey(item) === item)
  return [...new Set(keys)].slice(0, most)
}

function itemOf (value: unknown): FeaturedItem | null {
  if (typeof value !== 'object' || value === null) return null
  const { app, name, apps } = value as Record<string, unknown>
  if (typeof app === 'string') return appKey(app) === app ? { app } : null
  const keys = keysOf(apps, MAX_FOLDER)
  return keys.length === 0 ? null : { name: displayName(name) ?? 'Folder', apps: keys }
}

const placeOf = (value: unknown, least: number): number | null => typeof value === 'number' && Number.isInteger(value) && value >= least && value <= MAX_PLACE ? value : null

/** The arrangement out of a page's message or a file. Anything that is not one is dropped, piece by piece: a page is not trusted and a person can edit the file. */
export function readArrangement (value: unknown): FeaturedArrangement {
  const record = typeof value === 'object' && value !== null ? value as Record<string, unknown> : {}
  return {
    dock: Array.isArray(record['dock']) ? listOf(record['dock']).flatMap((each) => itemOf(each) ?? []).slice(0, MAX_DOCK) : null,
    home: listOf(record['home']).flatMap((each) => {
      const item = itemOf(each)
      if (item === null) return []
      const { x, y } = each as Record<string, unknown>
      const [column, row] = [placeOf(x, -MAX_PLACE), placeOf(y, 0)]
      return column === null || row === null ? [] : [{ ...item, x: column, y: row }]
    }).slice(0, MAX_HOME),
    hidden: keysOf(record['hidden'], MAX_KEYS)
  }
}

/** The state with the arrangement a page sent. */
export const arrange = (state: FeaturedState, sent: unknown): FeaturedState => ({ ...state, ...readArrangement(sent) })

/** The state out of a parsed file. */
export function parseState (parsed: unknown): FeaturedState {
  const record = typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
  if (record['version'] !== FILE_VERSION) return EMPTY_STATE
  const pin = typeof record['newcomerPin'] === 'string' && appKey(record['newcomerPin']) === record['newcomerPin'] ? record['newcomerPin'] : null
  return { newcomerPin: pin, newcomerName: pin === null ? null : displayName(record['newcomerName']), given: record['given'] === true || pin !== null, ...readArrangement(record) }
}

export function serializeState (state: FeaturedState): string {
  return JSON.stringify({ version: FILE_VERSION, ...state }, null, 2)
}
