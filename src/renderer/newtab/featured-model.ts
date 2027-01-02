// The featured Web3sites as the new tab shows them: the entries the build ships, their groups, and what this profile chose about them.
// Pure, so the rules run under plain vitest; `featured.ts` adds the icons, `home/` the page.
import type { StoredArrangement, StoredItem } from './home/arrangement.js'

/** The groups of All apps, in the order they show. */
export const CATEGORIES = [
  { id: 'watch', name: 'Watch & listen', short: 'Watch' },
  { id: 'chat', name: 'Chat & forums', short: 'Chat' },
  { id: 'files', name: 'Files & privacy', short: 'Files' },
  { id: 'notes', name: 'Notes & planning', short: 'Notes' },
  { id: 'read', name: 'Read & learn', short: 'Read' },
  { id: 'games', name: 'Games', short: 'Games' },
  { id: 'money', name: 'Money & wallets', short: 'Money' },
  { id: 'build', name: 'Build & publish', short: 'Build' },
  { id: 'web3', name: 'Explore Web3', short: 'Web3' }
] as const

export type CategoryId = typeof CATEGORIES[number]['id']

/** What an app is built on, when that is a group of its own: a person who knows one of them finds the others. */
export const COMMUNITIES = [
  { id: 'pear', name: 'Made with Pear', short: 'Pear' }
] as const

export type CommunityId = typeof COMMUNITIES[number]['id']

export interface FeaturedEntry {
  /** A lowercase slug, stable across releases: a profile's own arrangement names the app by it. */
  readonly id: string
  readonly name: string
  /** What the app does, in a few words. */
  readonly summary: string
  readonly url: string
  /** A file in `featured/`; null draws a letter. */
  readonly icon: string | null
  readonly category: CategoryId
  readonly community?: CommunityId
  /** Its place in the dock of a person who never changed theirs; absent, it is in All apps alone. */
  readonly dock?: number
  /** Set by hand while the app lags a security or funds fix upstream; the data test refuses an entry that has it. */
  readonly hold?: { readonly reason: string }
}

/** An app as the page draws it. */
export interface FeaturedApp {
  readonly id: string
  readonly name: string
  readonly summary: string
  readonly url: string
  readonly icon: string | null
}

/** What main keeps for this profile (`src/main/newtab/featured-state.ts` writes it). */
export interface FeaturedPrefs extends StoredArrangement {
  /** The app a new profile was given first, or null when none was. */
  readonly newcomerPin: string | null
  /** What to call that app when it is not among the shipped entries. */
  readonly newcomerName: string | null
}

export const NO_PREFS: FeaturedPrefs = { newcomerPin: null, newcomerName: null, dock: null, home: [], hidden: [] }

const isText = (value: unknown): value is string => typeof value === 'string'
const texts = (value: unknown): string[] => Array.isArray(value) ? (value as unknown[]).filter(isText) : []

function readItem (value: unknown): StoredItem | null {
  if (typeof value !== 'object' || value === null) return null
  const { app, name, apps } = value as Record<string, unknown>
  if (isText(app)) return { app }
  return isText(name) && texts(apps).length > 0 ? { name, apps: texts(apps) } : null
}

/** The choices out of what main answered; anything else is none, so a page never fails to draw. */
export function readPrefs (answer: unknown): FeaturedPrefs {
  if (typeof answer !== 'object' || answer === null) return NO_PREFS
  const { newcomerPin, newcomerName, dock, home, hidden } = answer as Record<string, unknown>
  const listed = (value: unknown): unknown[] => Array.isArray(value) ? value as unknown[] : []
  return {
    newcomerPin: isText(newcomerPin) ? newcomerPin : null,
    newcomerName: isText(newcomerName) ? newcomerName : null,
    dock: Array.isArray(dock) ? listed(dock).flatMap((each) => readItem(each) ?? []) : null,
    home: listed(home).flatMap((each) => {
      const item = readItem(each)
      const { x, y } = each as { x?: unknown, y?: unknown } ?? {}
      return item !== null && Number.isInteger(x) && Number.isInteger(y) ? [{ ...item, x: x as number, y: y as number }] : []
    }),
    hidden: texts(hidden)
  }
}

const ORIVON_NAME = /^ipfs:\/\/([a-z0-9-]+)\.orivonstack\.eth\/?$/
const SLUG = /^[a-z0-9-]+$/

/** The app a profile was given that is not in the shipped set. An id, or an `ipfs://<id>.orivonstack.eth` address, gets that name's label as its name; any other address its host. Null when the text is neither. */
export function outsideApp (key: string, name?: string | null): FeaturedApp | null {
  const label = SLUG.test(key) ? key : ORIVON_NAME.exec(key)?.[1]
  if (label !== undefined) return { id: key, name: name ?? label, summary: '', url: `ipfs://${label}.orivonstack.eth`, icon: null }
  try {
    return { id: key, name: name ?? new URL(key).host, summary: '', url: key, icon: null }
  } catch {
    return null
  }
}

/** Every app the page can draw, by the key an arrangement names it with: the shipped ones and the one this profile was given. */
export function appsByKey (entries: readonly FeaturedEntry[], prefs: Pick<FeaturedPrefs, 'newcomerPin' | 'newcomerName'>): ReadonlyMap<string, FeaturedApp> {
  const apps = new Map<string, FeaturedApp>(entries.map((entry) => [entry.id, entry]))
  const pin = prefs.newcomerPin
  if (pin !== null && givenKey(entries, pin) === pin && !apps.has(pin)) {
    const given = outsideApp(pin, prefs.newcomerName)
    if (given !== null) apps.set(pin, given)
  }
  return apps
}

const hostOf = (address: string): string | null => URL.canParse(address) ? new URL(address).host : null

/** The key of the app a profile was given: the shipped entry's id when it is one of them, named by its id or by its address, whichever way that is written. */
const givenKey = (entries: readonly FeaturedEntry[], pin: string): string => entries.find((entry) => entry.id === pin || (hostOf(pin) !== null && hostOf(entry.url) === hostOf(pin)))?.id ?? pin

/** The dock of a person who never changed it: the app their profile was given, then the shipped ones that say so. */
export function firstDock (entries: readonly FeaturedEntry[], prefs: Pick<FeaturedPrefs, 'newcomerPin'>): string[] {
  const shipped = entries.filter((entry) => entry.dock !== undefined).sort((a, b) => (a.dock ?? 0) - (b.dock ?? 0)).map((entry) => entry.id)
  if (prefs.newcomerPin === null) return shipped
  const given = givenKey(entries, prefs.newcomerPin)
  return [given, ...shipped.filter((id) => id !== given)]
}

export interface AppGroup {
  readonly id: string
  readonly name: string
  readonly apps: readonly FeaturedEntry[]
}

const byName = (a: FeaturedEntry, b: FeaturedEntry): number => shortName(a.name).localeCompare(shortName(b.name), 'en')

/** An app's name under its icon: Orivon's own go without the "Orivon" in front of each. */
export const shortName = (name: string): string => name.replace(/^Orivon (?=\S)/, '')

/** The groups of All apps with the hidden ones left out: each category, then each community, the apps of each by name so that none stands before another by choice. */
export function groupsOf (entries: readonly FeaturedEntry[], hidden: readonly string[]): AppGroup[] {
  const shown = entries.filter((entry) => !hidden.includes(entry.id)).sort(byName)
  return [
    ...CATEGORIES.map(({ id, name }) => ({ id, name, apps: shown.filter((entry) => entry.category === id) })),
    ...COMMUNITIES.map(({ id, name }) => ({ id, name, apps: shown.filter((entry) => entry.community === id) }))
  ].filter((group) => group.apps.length > 0)
}

/** The apps that answer to what was typed: those whose name starts with it, then those that hold it in the name, then in what they do or in their group. */
export function findApps (entries: readonly FeaturedEntry[], hidden: readonly string[], typed: string): FeaturedEntry[] {
  const text = typed.trim().toLowerCase()
  if (text === '') return []
  const rank = (entry: FeaturedEntry): number => {
    const name = entry.name.toLowerCase()
    if (name.startsWith(text) || shortName(entry.name).toLowerCase().startsWith(text)) return 0
    if (name.includes(text)) return 1
    const group = CATEGORIES.find(({ id }) => id === entry.category)?.name ?? ''
    const community = COMMUNITIES.find(({ id }) => id === entry.community)?.name ?? ''
    return `${entry.summary} ${group} ${community}`.toLowerCase().includes(text) ? 2 : 3
  }
  return entries.filter((entry) => !hidden.includes(entry.id)).sort(byName).map((entry) => ({ entry, rank: rank(entry) })).filter((found) => found.rank < 3).sort((a, b) => a.rank - b.rank).map((found) => found.entry)
}

/** What a folder of two apps is called at first: their group's short name when they share one. */
export function folderName (entries: readonly FeaturedEntry[], first: string, second: string): string {
  const [a, b] = [first, second].map((id) => entries.find((entry) => entry.id === id))
  if (a === undefined || b === undefined || a.category !== b.category) return 'Folder'
  return CATEGORIES.find(({ id }) => id === a.category)?.short ?? 'Folder'
}

/** The longest a summary reads on one line of the All apps list. */
const SUMMARY_MOST = 40

/** A `.eth` name's site, wherever the name points, or a site named by its own key or contents: nothing that one server could take away or change. */
const isLasting = (url: string): boolean => /^(?!http:)[a-z]+:\/\/(?:[a-z0-9-]+\.)+eth\/?$/.test(url) || /^(?!https?:)[a-z]+:\/\/[a-z0-9]{46,90}\/?$/.test(url)

/** The problems with a shipped entry list; empty when it is sound. `iconExists` answers for a file in `featured/`. */
export function featuredProblems (entries: readonly FeaturedEntry[], iconExists: (file: string) => boolean): string[] {
  const problems: string[] = []
  const ids = new Set<string>()
  const urls = new Set<string>()
  const docks = new Set<number>()
  for (const entry of entries) {
    const say = (problem: string): void => { problems.push(`${entry.id}: ${problem}`) }
    if (!SLUG.test(entry.id)) say('the id is not a lowercase slug')
    if (ids.has(entry.id)) say('the id is used twice')
    ids.add(entry.id)
    if (!isLasting(entry.url)) say('the url is neither a .eth name nor a site by its own key')
    if (urls.has(entry.url)) say('the url is used twice')
    urls.add(entry.url)
    if (entry.name.trim() === '') say('the name is empty')
    if (entry.summary.trim() === '' || entry.summary.length > SUMMARY_MOST) say(`the summary is empty or longer than ${String(SUMMARY_MOST)} characters`)
    if (entry.icon !== null && !iconExists(entry.icon)) say(`the icon ${entry.icon} is not in featured/`)
    if (!CATEGORIES.some(({ id }) => id === entry.category)) say(`there is no category ${entry.category}`)
    if (entry.community !== undefined && !COMMUNITIES.some(({ id }) => id === entry.community)) say(`there is no community ${entry.community}`)
    if (entry.dock !== undefined && (!Number.isInteger(entry.dock) || docks.has(entry.dock))) say('the dock place is not a number of its own')
    if (entry.dock !== undefined) docks.add(entry.dock)
  }
  return problems
}

/** The entries marked as lagging a security or funds fix, each with its reason. The shipped list must have none: CI fails on one until the port catches up or the entry leaves. */
export function heldEntries (entries: readonly FeaturedEntry[]): string[] {
  return entries.flatMap((entry) => entry.hold === undefined ? [] : [`${entry.id}: ${entry.hold.reason}`])
}
