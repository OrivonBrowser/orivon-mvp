// How the registry's rows are written to disk and read back. Both files are untrusted on the way in: a row survives only
// if every field has the type and the value it must have, and an installed row is rebuilt from its pinned declaration,
// which is read again by the loader's own reader and must hash to the hash the row carries.
import type { Integration, IntegrationType, IntegrationWidget } from '../../contracts/index.js'
import { isolationKeyFromUrl } from '../../broker/policy/origin.js'
import { integrationPrincipal } from '../../broker/policy/principal.js'
import { BROWSER_SCOPE, ENTRY_STATES, GROUP_BY_TYPE, KEY_KIND_BY_TYPE, STATES_BY_GROUP, fitsDeclaration, groupOf, isWidgetKey, scopeOfKey, widgetKey } from '../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../integrations/registry-model.js'
import { declarationHashOf, readIntegrations } from '../../loader/manifest/integrations.js'
import { declaredRowAt } from '../../integrations/load-rows.js'
import { UNSAFE_TEXT_CHARS } from '../../loader/manifest/manifest.js'
import { readWidgets } from '../../loader/manifest/widgets.js'
import { isRecord } from './stored-file.js'

/** Rows a file may hold. Provisional: far more than a person installs. */
export const MAX_ROWS = 1024
const MAX_KEY_LENGTH = 128
/** The longest id the registry takes: `builtin:std-` and a 96-character standard code. */
const MAX_ID_LENGTH = 108
const BUILT_IN_PREFIX = 'builtin:'
const SHA256 = /^[0-9a-f]{64}$/

/** The longest manifest `version` the loader takes, so a recorded one is read back whole. */
const MAX_VERSION = 256

/** A manifest version a grant record may keep for a page to print: text the manifest reader would have let through. Any other value is no version, and the record is read all the same. */
export const isRecordedVersion = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_VERSION && value.trim() === value && !UNSAFE_TEXT_CHARS.test(value)

/** What the person chose for a built-in row. The row itself, and what it provides and uses, come from the browser. */
export interface BuiltInChoice {
  readonly id: string
  readonly key: string
  readonly order: number
  readonly state: EntryState
  readonly isDefault?: true
  readonly privateWindows?: boolean
}

export function choiceOf (entry: IntegrationEntry): BuiltInChoice {
  return {
    id: entry.id,
    key: entry.key,
    order: entry.order,
    state: entry.state,
    ...(entry.isDefault === true ? { isDefault: true as const } : {}),
    ...(entry.privateWindows === undefined ? {} : { privateWindows: entry.privateWindows })
  }
}

const isOrder = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
const isState = (value: unknown): value is EntryState => typeof value === 'string' && (ENTRY_STATES as readonly string[]).includes(value)

/** The choices a file lists, in file order; a row that is not a choice, or repeats an earlier one, is dropped. */
export function parseBuiltInChoices (list: unknown): BuiltInChoice[] {
  if (!Array.isArray(list)) return []
  const choices: BuiltInChoice[] = []
  const seen = new Set<string>()
  for (const item of list.slice(0, MAX_ROWS) as unknown[]) {
    if (!isRecord(item)) continue
    const { id, key, order, state, isDefault, privateWindows } = item
    if (typeof id !== 'string' || !id.startsWith(BUILT_IN_PREFIX) || id.length > MAX_ID_LENGTH || typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) continue
    if (!isOrder(order) || !isState(state)) continue
    if ((isDefault !== undefined && typeof isDefault !== 'boolean') || (privateWindows !== undefined && typeof privateWindows !== 'boolean')) continue
    if (seen.has(`${id}\n${key}`)) continue
    seen.add(`${id}\n${key}`)
    choices.push({ id, key, order, state, ...(isDefault === true ? { isDefault: true as const } : {}), ...(privateWindows === undefined ? {} : { privateWindows }) })
  }
  return choices
}

/** What an installed row writes: everything the row holds that the declaration does not already say. */
export function storedInstalled (entry: IntegrationEntry): Record<string, unknown> {
  return {
    id: entry.id,
    principal: entry.principal,
    type: entry.type,
    key: entry.key,
    origin: entry.origin,
    state: entry.state,
    order: entry.order,
    ...(entry.isDefault === true ? { isDefault: true } : {}),
    ...(entry.privateWindows === undefined ? {} : { privateWindows: entry.privateWindows }),
    ...(entry.enginePlaced === true ? { enginePlaced: true } : {}),
    declarationHash: entry.declarationHash,
    declaration: entry.declaration,
    ...(entry.widget === undefined ? {} : { widget: entry.widget }),
    installedAt: entry.installedAt
  }
}

export const serializeBuiltInChoices = (choices: readonly BuiltInChoice[]): string => JSON.stringify({ version: 1, entries: choices })

/** An exclusive group, by the type and the key its rows share. */
export interface GroupRef {
  readonly type: IntegrationType
  readonly key: string
}

/**
 * `handBack` is the groups a private session's copy left without the row the person had active, so the built-in beside it
 * may stand in; `leftOut` is the Account rows the copy did not carry, kept so the window can say they are not available in it. A profile's own file never has either.
 */
export const serializeInstalled = (entries: readonly IntegrationEntry[], handBack: readonly GroupRef[] = [], leftOut: readonly IntegrationEntry[] = []): string =>
  JSON.stringify({ version: 1, entries: entries.map(storedInstalled), ...(handBack.length > 0 ? { handBack } : {}), ...(leftOut.length > 0 ? { leftOut: leftOut.map(storedInstalled) } : {}) })

/** The exclusive groups a file lists, in file order; anything else, or a repeat of an earlier one, is dropped. A file without the list names none. */
export function parseHandBack (list: unknown): GroupRef[] {
  if (!Array.isArray(list)) return []
  const groups: GroupRef[] = []
  const seen = new Set<string>()
  for (const item of list.slice(0, MAX_ROWS) as unknown[]) {
    if (!isRecord(item)) continue
    const { type, key } = item
    if (typeof type !== 'string' || !Object.hasOwn(GROUP_BY_TYPE, type) || typeof key !== 'string') continue
    if (groupOf(type as IntegrationType, key) !== 'exclusive' || key.length === 0 || key.length > MAX_KEY_LENGTH || seen.has(`${type}\n${key}`)) continue
    seen.add(`${type}\n${key}`)
    groups.push({ type: type as IntegrationType, key })
  }
  return groups
}

function keyFits (declaration: Integration, key: string): boolean {
  if (key.length === 0 || key.length > MAX_KEY_LENGTH) return false
  if (KEY_KIND_BY_TYPE[declaration.type] === 'scope') return key === BROWSER_SCOPE || isolationKeyFromUrl(key) === key
  return fitsDeclaration(declaration, key)
}

/** The declaration as the loader reads a pinned one; undefined when it does not read as exactly one integration. */
function pinnedDeclaration (raw: unknown): Integration | undefined {
  try {
    const read = readIntegrations({ integrations: [raw] }, true)
    return read.integrations?.length === 1 ? read.integrations[0] : undefined
  } catch {
    return undefined
  }
}

/** The widget as the loader reads one out of a manifest; undefined when it does not read as exactly one. */
function pinnedWidget (raw: unknown): IntegrationWidget | undefined {
  try {
    const read = readWidgets({ widgets: [raw] })
    return read.ignored.length === 0 && read.widgets?.length === 1 ? read.widgets[0] : undefined
  } catch {
    return undefined
  }
}

/** One stored widget row, or null. It has no declaration and no principal: its name, key, id and scope come from the widget and the origin. */
function widgetEntryOf (item: Record<string, unknown>): IntegrationEntry | null {
  const { id, type, key, origin, state, order, privateWindows, widget, installedAt } = item
  if (typeof origin !== 'string' || origin.includes('#') || isolationKeyFromUrl(origin) !== origin) return null
  const pinned = pinnedWidget(widget)
  if (pinned === undefined || type !== 'dashboard' || key !== widgetKey(pinned.id) || id !== `${origin}#${key}`) return null
  if (!isState(state) || !STATES_BY_GROUP.additive.includes(state) || !isOrder(order)) return null
  if ((privateWindows !== undefined && typeof privateWindows !== 'boolean') || typeof installedAt !== 'number' || !Number.isFinite(installedAt)) return null
  return {
    id: `${origin}#${key}`,
    type: 'dashboard',
    key,
    origin,
    builtIn: false,
    name: pinned.name,
    scope: BROWSER_SCOPE,
    state,
    order,
    ...(privateWindows === undefined ? {} : { privateWindows }),
    widget: pinned,
    installedAt
  }
}

/** One stored installed row, or null. The name and the scope come from the declaration and the key, never from the file. */
export function installedEntryOf (item: unknown): IntegrationEntry | null {
  if (!isRecord(item)) return null
  if (typeof item['key'] === 'string' && isWidgetKey(item['key'])) return widgetEntryOf(item)
  const { id, principal, type, key, origin, state, order, isDefault, privateWindows, enginePlaced, declarationHash, declaration, installedAt } = item
  if (typeof origin !== 'string' || typeof key !== 'string' || typeof declarationHash !== 'string' || !SHA256.test(declarationHash)) return null
  const pinned = pinnedDeclaration(declaration)
  if (pinned === undefined || declarationHashOf(pinned) !== declarationHash) return null
  const expected = integrationPrincipal(origin, pinned.id)
  const base = `${origin}#${pinned.id}`
  // A row a declaration brings to the load order under an id of its own: its place in the file is the one the declaration still names.
  const declared = typeof id === 'string' && id.startsWith(`${base}@`) ? declaredRowAt(pinned, id.slice(base.length), key) : undefined
  if (expected === null || principal !== expected || (id !== base && declared === undefined)) return null
  const entryType = declared === undefined ? pinned.type : 'data-gathering'
  if (type !== entryType || (declared === undefined && !keyFits(pinned, key))) return null
  // A tunnel an earlier build kept idle beside the active one is on: it can be picked, and carries nothing until it is.
  const held = entryType === 'tunnel' && state === 'idle' ? 'on' : state
  if (!isState(held) || !STATES_BY_GROUP[groupOf(entryType, key)].includes(held) || !isOrder(order)) return null
  if ((isDefault !== undefined && typeof isDefault !== 'boolean') || (privateWindows !== undefined && typeof privateWindows !== 'boolean') || (enginePlaced !== undefined && typeof enginePlaced !== 'boolean')) return null
  if (typeof installedAt !== 'number' || !Number.isFinite(installedAt)) return null
  return {
    id: declared === undefined ? base : id as string,
    principal: expected,
    type: entryType,
    key,
    origin,
    builtIn: false,
    name: declared?.source ?? pinned.name,
    scope: pinned.type === 'tunnel' ? scopeOfKey(key) : BROWSER_SCOPE,
    state: held,
    order,
    ...(isDefault === true ? { isDefault: true } : {}),
    ...(privateWindows === undefined ? {} : { privateWindows }),
    ...(enginePlaced === true && pinned.type === 'name-resolution' ? { enginePlaced: true as const } : {}),
    declarationHash,
    declaration: pinned,
    installedAt
  }
}

/** The keys of an installed row that this build reads and writes; any other key of a row it can read is kept as the file has it. */
export const ROW_KEYS: ReadonlySet<string> = new Set(['id', 'principal', 'type', 'key', 'origin', 'state', 'order', 'isDefault', 'privateWindows', 'enginePlaced', 'declarationHash', 'declaration', 'widget', 'installedAt'])

/** What tells one installed row from another in a file: the ones that share it are repeats. */
export const rowKey = (entry: IntegrationEntry): string => `${entry.id}\n${entry.key}`

/** An item of the list that is an object and is not read as a row (it does not hold, or it is one of the older rows past `MAX_ROWS`), and how many of the rows that are read stood before it. */
export interface UnreadItem {
  readonly index: number
  readonly position: number
  /** Set on a row or record this build can read that stands past the cap: kept as the file has it, and never acting. */
  readonly past?: true
}

/** How the items a file keeps hold an id: by one this build cannot read, or only by readable ones past the cap, which it reads no further. */
export type UnreadHold = 'unreadable' | 'past-cap'

/**
 * The installed rows a file lists, in file order, and the index in the list each came from. An item that does not hold, or repeats an earlier
 * row, is dropped and counted; the ones that are objects and do not hold are also named in `unread`, for the store to keep as they are. Every
 * item is read, wherever it stands: the cap bounds the rows this build reads and writes, not the rows it keeps. When more than `MAX_ROWS` rows hold,
 * the last `MAX_ROWS` in the order the file lists them are the rows and the older ones are named in `unread` too (marked `past`). The file lists rows in
 * the order the registry keeps them, which is not always the order they were added in, and `grants.json` lists records by when each principal was
 * first granted, so over the cap the two files can keep different integrations as their newest. `past` is how many of the items in `unread` are such
 * rows, which this build can read, and not rows it cannot.
 */
export function parseInstalledEntries (list: unknown): { readonly entries: IntegrationEntry[], readonly indexes: number[], readonly dropped: number, readonly unread: UnreadItem[], readonly past: number } {
  if (!Array.isArray(list)) return { entries: [], indexes: [], dropped: 0, unread: [], past: 0 }
  const entries: IntegrationEntry[] = []
  const indexes: number[] = []
  const unread: UnreadItem[] = []
  const seen = new Set<string>()
  let dropped = 0
  for (const [index, item] of (list as unknown[]).entries()) {
    const entry = installedEntryOf(item)
    if (entry === null) {
      dropped += 1
      if (isRecord(item)) unread.push({ index, position: entries.length })
      continue
    }
    if (seen.has(rowKey(entry))) { dropped += 1; continue }
    seen.add(rowKey(entry))
    entries.push(entry)
    indexes.push(index)
  }
  const older = Math.max(0, entries.length - MAX_ROWS)
  if (older === 0) return { entries, indexes, dropped, unread, past: 0 }
  entries.splice(0, older)
  const demoted = indexes.splice(0, older).map((index): UnreadItem => ({ index, position: 0, past: true }))
  const kept = [...unread.map((item): UnreadItem => ({ ...item, position: Math.max(0, item.position - older) })), ...demoted].sort((a, b) => a.index - b.index)
  return { entries, indexes, dropped: dropped + older, unread: kept, past: older }
}
