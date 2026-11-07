// What the connections file is made of: the record, how an item of the file is read into one, and whom an item this build does not use may name.
// `./connections.ts` holds the records and decides what is written; this file only reads and names.
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { MAX_CHOICES, isChoicePrincipal } from '../../wallet/address-groups.js'
import type { Kept, KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { isRecord } from '../integrations/stored-file.js'
import { keptRecordsWords } from './connections-words.js'
import type { UnreadItem, UnreadReading } from './connections-words.js'

/** How the connection was made: the person answered the question, or the site's Level 4 score made it without one. */
export type ConnectionHow = 'asked' | 'level-4'

export interface ConnectionRecord {
  readonly principal: string
  readonly code: string
  readonly connectedAt: number
  readonly how: ConnectionHow
  /** The groups of the code the person took back from the caller and has not put back since. */
  readonly switchedOff: readonly string[]
}

const MAX_NAME_CHARS = 100
const MAX_LISTED = 20

const KEYS: ReadonlySet<string> = new Set(['principal', 'code', 'connectedAt', 'how', 'switchedOff'])
export const MAX_MARKED_GROUPS = 32

function readMarks (value: unknown): readonly string[] | undefined {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_MARKED_GROUPS) return undefined
  if (!value.every((group) => typeof group === 'string' && isGroupId(group)) || new Set(value).size !== value.length) return undefined
  return value as string[]
}

/** The record an item of the file is, or undefined when this build cannot read it. A key it does not know does not stop the rest being read: `shape.known` carries it. */
export function readRecord (value: unknown): ConnectionRecord | undefined {
  if (!isRecord(value)) return undefined
  const { principal, code, connectedAt, how, switchedOff } = value
  if (!isChoicePrincipal(principal) || parsePrincipal(principal) === null) return undefined
  if (typeof code !== 'string' || parseStandardCode(code) === null) return undefined
  if (typeof connectedAt !== 'number' || !Number.isFinite(connectedAt) || (how !== 'asked' && how !== 'level-4')) return undefined
  const marks = readMarks(switchedOff)
  return marks === undefined ? undefined : { principal, code, connectedAt, how, switchedOff: marks }
}

export const keyOf = (principal: string, code: string): string => `${principal}\n${code}`

export const shape: KeptShape<ConnectionRecord> = {
  read: readRecord,
  keyOf: (record) => keyOf(record.principal, record.code),
  known: KEYS,
  write: (record) => JSON.stringify(record),
  limit: { max: MAX_CHOICES, keep: 'last' }
}

/** Who a principal in a kept record names: a site, or one of a site's integrations, as the origin it says it has. `principal` is the principal exactly as this build spells it, when the record spells it so. */
export interface Named {
  readonly kind: 'site' | 'integration' | 'other'
  readonly key: string
  readonly principal: string | undefined
}

/** The caller a principal text names, in any spelling of its origin; undefined when it names none that can be told. */
export function namedBy (text: unknown): Named | undefined {
  if (typeof text !== 'string') return undefined
  const parsed = parsePrincipal(text)
  if (parsed?.kind === 'site' || parsed?.kind === 'integration') return { kind: parsed.kind, key: parsed.origin, principal: text }
  if (parsed !== null) return { kind: 'other', key: text, principal: text }
  if (text.startsWith('integration:')) {
    const rest = text.slice('integration:'.length)
    const origin = isolationKeyFromUrl(rest.includes('#') ? rest.slice(0, rest.indexOf('#')) : rest)
    return origin === null ? undefined : { kind: 'integration', key: origin, principal: undefined }
  }
  if (text.startsWith('internal:') || text.includes('#')) return undefined
  const origin = isolationKeyFromUrl(text)
  return origin === null ? undefined : { kind: 'site', key: origin, principal: undefined }
}

/** Whether a record that names `held` may stand for `asker`. An integration is told from its siblings only when both are spelled exactly. */
export function mayBe (held: Named, asker: Named): boolean {
  if (held.kind !== asker.kind || held.key !== asker.key) return false
  return held.kind !== 'integration' || held.principal === undefined || asker.principal === undefined || held.principal === asker.principal
}

/** What a kept item of the file says: who it names, the code it says it has, and whether this build could read it all the same (a repeat, or one past the most it holds). */
export interface KeptNote {
  readonly named: Named | undefined
  readonly code: string | undefined
  readonly readable: boolean
}

export function noteOf (kept: Kept): KeptNote {
  let value: unknown
  try {
    value = JSON.parse(kept.text)
  } catch {
    return { named: undefined, code: undefined, readable: false }
  }
  const item = isRecord(value) ? value : {}
  return { named: namedBy(item['principal']), code: typeof item['code'] === 'string' ? item['code'] : undefined, readable: readRecord(value) !== undefined }
}

/** A name for a person to read: what it is cut to, with nothing in it that moves the text around. */
export function shown (text: string): string {
  const plain = text.replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, '?')
  const chars = [...plain]
  return chars.length <= MAX_NAME_CHARS ? plain : `${chars.slice(0, MAX_NAME_CHARS - 3).join('')}...`
}

/** The site an item may stand for, as the page lists it. */
function siteName (named: Named | undefined): string {
  return named === undefined ? 'no site that can be told' : named.kind === 'integration' ? shown(`an integration of ${named.key}`) : shown(named.key)
}

export function itemOf (kept: Kept, each: KeptNote): UnreadItem {
  const why = kept.repeat === true ? 'is followed by a later record of the same site and code' : kept.record !== undefined ? 'lies past the most records this version holds' : 'is in a form this version does not know'
  return { names: siteName(each.named), why }
}

const TOP_ITEM: UnreadItem = { names: 'the file itself', why: 'has a member this version does not know' }

/** What the file holds that this build does not use: the items kept as written, the records with a key it does not know, and the file's own members. Undefined when it holds none. */
export function unreadOf (layout: KeptLayout, held: readonly KeptNote[], carried: readonly (Named | undefined)[]): UnreadReading | undefined {
  const count = layout.kept.length + carried.length + (layout.top === '' ? 0 : 1)
  if (count === 0) return undefined
  const everySite = layout.top !== '' || held.some((each) => each.named === undefined) || carried.includes(undefined)
  const items: UnreadItem[] = []
  for (let at = 0; at < layout.kept.length && items.length < MAX_LISTED; at += 1) items.push(itemOf(layout.kept[at] as Kept, held[at] as KeptNote))
  for (let at = 0; at < carried.length && items.length < MAX_LISTED; at += 1) items.push({ names: siteName(carried[at]), why: 'has a key this version does not know' })
  if (layout.top !== '' && items.length < MAX_LISTED) items.push(TOP_ITEM)
  return { kind: 'records', copied: false, count, items, everySite, words: keptRecordsWords(count, everySite) }
}

/** The principal a key of `layout.carried` (`<principal>\n<code>`) names. */
export const principalOfKey = (key: string): string => key.slice(0, key.indexOf('\n'))


/**
 * The records with what the readable items kept beside them say: a record kept because a later one has its caller and code, or because the list is past its limit, is
 * one whose switch-offs this build can read, and what is taken out of the file must not take them. They are added to the record that stands for the caller, and a caller that
 * has none gets the kept one, in place of the oldest record that carries no switch-off when the list is full. A group the person switched on since the file was read (`switchedOn`,
 * the groups by `keyOf`) is left out: their last say stands over a mark the file held before it.
 */
export function withReadableMarks (records: readonly ConnectionRecord[], kept: readonly Kept[], switchedOn: ReadonlyMap<string, ReadonlySet<string>> = new Map()): ConnectionRecord[] {
  const byKey = new Map(records.map((record) => [keyOf(record.principal, record.code), record]))
  for (const item of kept) {
    const held = item.record as ConnectionRecord | undefined
    if (held === undefined) continue
    const key = keyOf(held.principal, held.code)
    const on = switchedOn.get(key)
    const found = on === undefined ? held : { ...held, switchedOff: held.switchedOff.filter((group) => !on.has(group)) }
    if (found.switchedOff.length === 0) continue
    const live = byKey.get(key)
    if (live === undefined) {
      if (byKey.size >= MAX_CHOICES) {
        const oldest = [...byKey].find(([, record]) => record.switchedOff.length === 0)
        if (oldest === undefined) continue
        byKey.delete(oldest[0])
      }
      byKey.set(key, found)
      continue
    }
    const merged = [...new Set([...live.switchedOff, ...found.switchedOff])].slice(0, MAX_MARKED_GROUPS)
    if (merged.length > live.switchedOff.length) byKey.set(key, { ...live, switchedOff: merged })
  }
  return [...byKey.values()]
}
