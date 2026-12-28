// What `installed.json` holds that this build does not understand, kept as the file has it: the rows it cannot read (a newer build wrote
// them, or a hand edit left them), the keys of a row it can read that it does not know, and the keys of the file it does not know. A save
// writes them all back, so a downgrade or a hand edit never costs the person a row or a setting they cannot see. The scan of a file's text
// and the placement of the kept items are shared with `unread-grants.ts`, which keeps `grants.json` by the same rules.
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { integrationPrincipal, parsePrincipal } from '../../broker/policy/principal.js'
import { isWidgetKey } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { ROW_KEYS, rowKey, storedInstalled } from './entry-codec.js'
import type { UnreadItem } from './entry-codec.js'
import { isRecord } from './stored-file.js'

const MAX_ORIGIN_LENGTH = 2048
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'entries', 'handBack', 'leftOut'])
/** How many rows' unknown keys are kept in memory for a row that is gone, so that an undo finds them. */
export const MAX_CARRIED = 256

/** A row kept as the file had it. `position` is how many readable rows stood before it. */
export interface UnreadRow {
  readonly text: string
  /**
   * The sites it names, by its origin, by the start of its id and by the principal it writes, as written and as the registry spells a site. Only a name
   * that parses to an origin names a site: a row none of whose names does is empty here, and holds every site.
   */
  readonly origins: readonly string[]
  /** Its `id` as written, when it is a text, and as the registry would spell it (the origin in its canonical form). */
  readonly ids: readonly string[]
  /** The principals it names: the one its id gives, and the one it writes, when it writes one of an integration. */
  readonly principals: readonly string[]
  /** Whether it names no principal although it should (its id gives none and is not that of a widget, which runs as its site) and writes none. */
  readonly unnamed: boolean
  readonly position: number
  /** Whether it is a row this build can read that stands past the cap, and not one it cannot read. */
  readonly past?: true
}

/** The keys of a row this build can read that it does not know, as the file wrote them, and the row they belong to. */
export interface RowExtras {
  readonly fingerprint: string
  readonly members: string
}

/**
 * The unknown keys kept for the rows (or records) of a file: `extras` are those of the rows the last text held, and `carried` those of rows that left
 * since, oldest first, so that the cap on what is carried keeps the newest.
 */
export interface CarriedExtras<K> {
  readonly extras: ReadonlyMap<K, RowExtras>
  readonly carried: ReadonlyMap<K, RowExtras>
}

/** Where the kept rows stand among the readable ones, and what else of the file is kept: `order` is the keys of the readable rows in file order. */
export interface InstalledLayout extends CarriedExtras<string> {
  readonly unread: readonly UnreadRow[]
  readonly order: readonly string[]
  /** The members of the file this build does not know, as written, or empty. */
  readonly top: string
}

export const NO_LAYOUT: InstalledLayout = { unread: [], order: [], extras: new Map(), carried: new Map(), top: '' }

const WHITESPACE = ' \t\n\r'

const skipSpace = (text: string, from: number): number => {
  let at = from
  while (at < text.length && WHITESPACE.includes(text.charAt(at))) at += 1
  return at
}

const endOfString = (text: string, start: number): number => {
  for (let at = start + 1; at < text.length; at += 1) {
    if (text.charAt(at) === '\\') at += 1
    else if (text.charAt(at) === '"') return at + 1
  }
  return text.length
}

/** Where the JSON value that begins at `start` ends. The text is JSON that parsed, so nothing in it is malformed. */
function endOfValue (text: string, start: number): number {
  const first = text.charAt(start)
  if (first === '"') return endOfString(text, start)
  if (first !== '{' && first !== '[') {
    let at = start
    while (at < text.length && !',]}'.includes(text.charAt(at)) && !WHITESPACE.includes(text.charAt(at))) at += 1
    return at
  }
  let depth = 0
  for (let at = start; at < text.length; at += 1) {
    const char = text.charAt(at)
    if (char === '"') at = endOfString(text, at) - 1
    else if (char === '{' || char === '[') depth += 1
    else if (char === '}' || char === ']') {
      depth -= 1
      if (depth === 0) return at + 1
    }
  }
  return text.length
}

/** One member of a JSON object: its key, and its text as written (the key as written, a colon, the value as written). */
export interface RawMember {
  readonly key: string
  readonly member: string
}

/** The members of the JSON object `text` in the order written; undefined when it is not an object. The text is JSON that parsed. */
export function rawMembers (text: string): RawMember[] | undefined {
  let at = skipSpace(text, 0)
  if (text.charAt(at) !== '{') return undefined
  at += 1
  const members: RawMember[] = []
  for (;;) {
    at = skipSpace(text, at)
    if (text.charAt(at) !== '"') return members
    const keyEnd = endOfString(text, at)
    const key = JSON.parse(text.slice(at, keyEnd)) as string
    const valueAt = skipSpace(text, skipSpace(text, keyEnd) + 1)
    const end = endOfValue(text, valueAt)
    members.push({ key, member: `${text.slice(at, keyEnd)}:${text.slice(valueAt, end)}` })
    at = skipSpace(text, end)
    if (text.charAt(at) === ',') at += 1
  }
}

/** The text of each element of the list `text` holds. */
export function rawElements (text: string): string[] {
  const rows: string[] = []
  let at = 1
  for (;;) {
    at = skipSpace(text, at)
    if (at >= text.length || text.charAt(at) === ']') return rows
    const end = endOfValue(text, at)
    rows.push(text.slice(at, end))
    at = skipSpace(text, end)
    if (text.charAt(at) === ',') at += 1
  }
}

/**
 * The text of each element of the list `key` names (`entries` for installed.json, `grants` for grants.json) of a file that parsed as a JSON object,
 * exactly as written; undefined when the file has no such list. A re-serialised row is not the same bytes: numbers, escapes, key order and repeated keys change.
 */
export function rawRows (text: string, key = 'entries'): string[] | undefined {
  const members = rawMembers(text)
  const last = members?.findLast((member) => member.key === key)
  const list = last?.member.slice(last.member.indexOf(':', endOfString(last.member, 0)) + 1)
  return list === undefined || !list.startsWith('[') ? undefined : rawElements(list)
}

/** The text each item of the parsed `list` was written as, by index; undefined when the text of the file cannot be matched to the list. */
export function itemTexts (list: readonly unknown[], text: string, key = 'entries'): readonly string[] | undefined {
  const texts = rawRows(text, key)
  return texts?.length === list.length ? texts : undefined
}

/**
 * The members of `item` that are not among `known`, as written, joined by commas; empty when there are none. They are taken from `text`, the
 * item as the file wrote it, or from the parsed item when the text cannot be matched to it. A key repeated keeps its last member, as parsing does.
 */
export function unknownMembers (item: unknown, text: string | undefined, known: ReadonlySet<string>): string {
  const written = text === undefined ? undefined : rawMembers(text)
  const members = written ?? (isRecord(item) ? Object.entries(item).map(([key, value]) => ({ key, member: `${JSON.stringify(key)}:${JSON.stringify(value)}` })) : [])
  const last = new Map(members.map((member) => [member.key, member.member]))
  return [...last].filter(([key]) => !known.has(key)).map(([, member]) => member).join(',')
}

/** The principal a row writes in its `principal`, when it is the principal of an integration. */
function writtenPrincipal (item: unknown): { readonly principal: string, readonly origin: string } | undefined {
  if (!isRecord(item) || typeof item['principal'] !== 'string') return undefined
  const parsed = parsePrincipal(item['principal'])
  return parsed?.kind === 'integration' ? { principal: item['principal'], origin: parsed.origin } : undefined
}

/** The sites `named` name, each as the registry would spell it and, when it differs, as written; what is not a text of a sane length, or parses to no origin, names none. */
export function spellingsOf (named: readonly unknown[]): string[] {
  const origins = new Set<string>()
  for (const site of named) {
    if (typeof site !== 'string' || site.length === 0 || site.length > MAX_ORIGIN_LENGTH) continue
    const key = isolationKeyFromUrl(site)
    if (key === null) continue
    origins.add(site)
    origins.add(key)
  }
  return [...origins]
}

/** The sites a row names, by its origin, by the start of its id and by the principal it writes, each as the registry would spell it and, when it differs, as written. A name that parses to no origin names no site. */
function originsOf (item: unknown): string[] {
  if (!isRecord(item)) return []
  const { origin, id } = item
  return spellingsOf([origin, typeof id === 'string' && id.includes('#') ? id.slice(0, id.indexOf('#')) : undefined, writtenPrincipal(item)?.origin])
}

/** The ids a row holds: its `id` as written, and the same with the origin before the `#` spelled as the registry spells it, since the registry writes `<origin>#<declaration id>`. */
function idsOf (id: unknown): string[] {
  if (typeof id !== 'string') return []
  const at = id.indexOf('#')
  const key = at < 0 ? null : isolationKeyFromUrl(id.slice(0, at))
  return key === null ? [id] : [...new Set([id, `${key}${id.slice(at)}`])]
}

/** The principals a row names, from its id `<origin>#<declarationId>` and from the one it writes, and whether it names none although it has one to name. */
function principalsOf (item: unknown, id: unknown): { readonly principals: string[], readonly unnamed: boolean } {
  const principals = new Set<string>()
  const at = typeof id === 'string' ? id.indexOf('#') : -1
  const fromId = typeof id === 'string' && at >= 0 ? integrationPrincipal(id.slice(0, at), id.slice(at + 1)) : null
  if (fromId !== null) principals.add(fromId)
  const written = writtenPrincipal(item)
  if (written !== undefined) principals.add(written.principal)
  const widget = typeof id === 'string' && at >= 0 && isWidgetKey(id.slice(at + 1))
  return { principals: [...principals], unnamed: principals.size === 0 && !widget }
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/** The item as the file wrote it (`own`); when that cannot be had, or is not JSON, the parsed item written again. */
export function asWritten (own: string | undefined, item: unknown): string {
  return own !== undefined && isJson(own) ? own : JSON.stringify(item)
}

/** The rows `found` names, as the file wrote them. When the file's text cannot be matched to its parsed list, a row is written from what was parsed. */
export function keepUnread (list: readonly unknown[], text: string, found: readonly UnreadItem[]): UnreadRow[] {
  const texts = itemTexts(list, text)
  return found.map(({ index, position, past }) => {
    const item = list[index]
    const id = isRecord(item) && typeof item['id'] === 'string' ? item['id'] : undefined
    return { text: asWritten(texts?.[index], item), origins: originsOf(item), ids: idsOf(id), ...principalsOf(item, id), position, ...(past === true ? { past } : {}) }
  })
}

/** What tells a written row from the one it replaced: the declaration it carries and when it was added. */
const fingerprintOf = (row: IntegrationEntry): string => `${row.declarationHash ?? JSON.stringify(row.widget)}\n${String(row.installedAt)}`

/** The keys of each readable row that this build does not know, and of the file, for the store to write back. `indexes` is where each row stood in the list. */
export function keepExtras (list: readonly unknown[], text: string, rows: readonly IntegrationEntry[], indexes: readonly number[]): Pick<InstalledLayout, 'extras' | 'carried' | 'top'> {
  const texts = itemTexts(list, text)
  const extras = new Map<string, RowExtras>()
  rows.forEach((row, at) => {
    const index = indexes[at] ?? -1
    const members = unknownMembers(list[index], texts?.[index], ROW_KEYS)
    if (members !== '') extras.set(rowKey(row), { fingerprint: fingerprintOf(row), members })
  })
  return { extras, carried: new Map(), top: unknownMembers(undefined, text, FILE_KEYS) }
}

/** The unknown keys the row or record `key` has now: those it came with, or those carried for it, when they belong to the declaration written (`fingerprint`). */
export function extraOf<K> (layout: CarriedExtras<K>, key: K, fingerprint: string): RowExtras | undefined {
  return [layout.extras.get(key), layout.carried.get(key)].find((held) => held?.fingerprint === fingerprint)
}

/**
 * What a save that wrote the keys `own` carries on: the sets of the last text that were not written now, behind those carried before, newest last. The
 * cap keeps the newest, so the row or record that has just left, the one an undo asks for, is always kept, however it left (removed, or written anew).
 */
export function carriedAfter<K> (layout: CarriedExtras<K>, own: ReadonlyMap<K, RowExtras>): Map<K, RowExtras> {
  return new Map([...layout.carried, ...layout.extras].filter(([key]) => !own.has(key)).slice(-MAX_CARRIED))
}

/**
 * Where the kept items of a list stand among the readable ones: for each slot (0 is the start, `n` the stand after the `n`th readable item), the
 * kept items that stand there. A kept item stands after the nearest readable item before it in the file that is still there (`at` maps the key of
 * each readable item now to its index; `order` is the keys the file had), or first when none is. The stores of installed.json and grants.json both place theirs by it.
 */
export function placeKept<T extends { readonly position: number }> (kept: readonly T[], order: readonly string[], at: ReadonlyMap<string, number>, count: number): T[][] {
  const following: T[][] = Array.from({ length: count + 1 }, () => [])
  for (const item of kept) {
    let slot = 0
    for (let before = Math.min(item.position, order.length) - 1; before >= 0; before -= 1) {
      const found = at.get(order[before] ?? '')
      if (found !== undefined) { slot = found + 1; break }
    }
    following[slot]?.push(item)
  }
  return following
}

/**
 * The text of `installed.json` for `rows`, and the layout that text has. A kept row stands after the nearest row before it in the file
 * that is still there, or first when none is; a row added since stands after the rows the file held. The keys a row has that this build does
 * not know are written with it for as long as it is the row they came with; a row written anew for the same id has none of them, and they come
 * back with the old row if it is put back.
 */
export function composeInstalled (rows: readonly IntegrationEntry[], layout: InstalledLayout): { readonly text: string, readonly layout: InstalledLayout } {
  const at = new Map(rows.map((row, index) => [rowKey(row), index]))
  const following = placeKept(layout.unread, layout.order, at, rows.length)
  const parts: string[] = []
  const unread: UnreadRow[] = []
  const order: string[] = []
  const extras = new Map<string, RowExtras>()
  const place = (slot: number): void => {
    for (const kept of following[slot] ?? []) {
      parts.push(kept.text)
      unread.push({ ...kept, position: order.length })
    }
  }
  place(0)
  rows.forEach((row, index) => {
    const key = rowKey(row)
    const extra = extraOf(layout, key, fingerprintOf(row))
    const written = JSON.stringify(storedInstalled(row))
    parts.push(extra === undefined ? written : `${written.slice(0, -1)},${extra.members}}`)
    if (extra !== undefined) extras.set(key, extra)
    order.push(key)
    place(index + 1)
  })
  // The keys of a row that is gone, or that a row of another declaration replaced, are not written, but are kept for the row they came with: a save
  // that undoes the change (a failed update takes back the old row) puts the row back with its keys.
  const carried = carriedAfter(layout, extras)
  const top = layout.top === '' ? '' : `,${layout.top}`
  return { text: `{"version":1,"entries":[${parts.join(',')}]${top}}`, layout: { unread, order, extras, carried, top: layout.top } }
}
