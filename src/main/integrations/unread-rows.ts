// The rows of `installed.json` this build could not read: a newer build wrote them, or a hand edit left them. They are the
// person's, so a save writes each back as the file had it, in its place, and the site each names counts as held.
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { rowKey, storedInstalled } from './entry-codec.js'
import type { UnreadItem } from './entry-codec.js'
import { isRecord } from './stored-file.js'

/** Rows kept as they are, and their bytes: far more than a downgrade or a hand edit leaves. Provisional. */
export const MAX_UNREAD_ROWS = 256
export const MAX_UNREAD_BYTES = 1024 * 1024
const MAX_ORIGIN_LENGTH = 2048

/** A row kept as the file had it. `position` is how many readable rows stood before it. */
export interface UnreadRow {
  readonly text: string
  readonly origins: readonly string[]
  readonly position: number
}

/** Where the kept rows stand among the readable ones: `order` is the keys of the readable rows in file order. */
export interface InstalledLayout {
  readonly unread: readonly UnreadRow[]
  readonly order: readonly string[]
}

export const NO_LAYOUT: InstalledLayout = { unread: [], order: [] }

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

/**
 * The text of each element of the `entries` list of a file that parsed as a JSON object, exactly as written; undefined when the file has no such list.
 * A re-serialised row is not the same bytes: numbers, escapes, key order and repeated keys change.
 */
export function rawRows (text: string): string[] | undefined {
  let at = skipSpace(text, 0)
  if (text.charAt(at) !== '{') return undefined
  at += 1
  let list: string | undefined
  for (;;) {
    at = skipSpace(text, at)
    if (text.charAt(at) !== '"') break
    const keyEnd = endOfString(text, at)
    const key = JSON.parse(text.slice(at, keyEnd)) as string
    at = skipSpace(text, skipSpace(text, keyEnd) + 1)
    const end = endOfValue(text, at)
    if (key === 'entries') list = text.slice(at, end)
    at = skipSpace(text, end)
    if (text.charAt(at) === ',') at += 1
  }
  if (list === undefined || !list.startsWith('[')) return undefined
  const rows: string[] = []
  let inList = 1
  for (;;) {
    inList = skipSpace(list, inList)
    if (inList >= list.length || list.charAt(inList) === ']') return rows
    const end = endOfValue(list, inList)
    rows.push(list.slice(inList, end))
    inList = skipSpace(list, end)
    if (list.charAt(inList) === ',') inList += 1
  }
}

/** The sites a row names, by its origin and by the start of its id, each as written and as the registry would spell it. */
function originsOf (item: unknown): string[] {
  if (!isRecord(item)) return []
  const { origin, id } = item
  const named = [origin, typeof id === 'string' && id.includes('#') ? id.slice(0, id.indexOf('#')) : undefined]
  const origins = new Set<string>()
  for (const site of named) {
    if (typeof site !== 'string' || site.length === 0 || site.length > MAX_ORIGIN_LENGTH) continue
    origins.add(site)
    const key = isolationKeyFromUrl(site)
    if (key !== null) origins.add(key)
  }
  return [...origins]
}

const isJson = (text: string): boolean => {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

/**
 * The rows `found` names, as the file wrote them, up to the limits. `past` counts those that did not fit. When the file's text cannot be
 * matched to its parsed list, a row is written from what was parsed.
 */
export function keepUnread (list: readonly unknown[], text: string, found: readonly UnreadItem[]): { readonly rows: UnreadRow[], readonly past: number } {
  const texts = rawRows(text)
  const matched = texts?.length === list.length
  const rows: UnreadRow[] = []
  let bytes = 0
  let past = 0
  for (const { index, position } of found) {
    const own = matched ? texts[index] : undefined
    const written = own !== undefined && isJson(own) ? own : JSON.stringify(list[index])
    const size = Buffer.byteLength(written)
    if (rows.length >= MAX_UNREAD_ROWS || bytes + size > MAX_UNREAD_BYTES) { past += 1; continue }
    bytes += size
    rows.push({ text: written, origins: originsOf(list[index]), position })
  }
  return { rows, past }
}

/**
 * The text of `installed.json` for `rows`, with each kept row put after the nearest row before it in the file that is still there, or first
 * when none is; and the layout that text has. A row added since stands after the rows the file held.
 */
export function composeInstalled (rows: readonly IntegrationEntry[], layout: InstalledLayout): { readonly text: string, readonly layout: InstalledLayout } {
  const at = new Map(rows.map((row, index) => [rowKey(row), index]))
  const following: UnreadRow[][] = Array.from({ length: rows.length + 1 }, () => [])
  for (const kept of layout.unread) {
    let slot = 0
    for (let before = Math.min(kept.position, layout.order.length) - 1; before >= 0; before -= 1) {
      const found = at.get(layout.order[before] ?? '')
      if (found !== undefined) { slot = found + 1; break }
    }
    following[slot]?.push(kept)
  }
  const parts: string[] = []
  const unread: UnreadRow[] = []
  const order: string[] = []
  const place = (slot: number): void => {
    for (const kept of following[slot] ?? []) {
      parts.push(kept.text)
      unread.push({ ...kept, position: order.length })
    }
  }
  place(0)
  rows.forEach((row, index) => {
    parts.push(JSON.stringify(storedInstalled(row)))
    order.push(rowKey(row))
    place(index + 1)
  })
  return { text: `{"version":1,"entries":[${parts.join(',')}]}`, layout: { unread, order } }
}
