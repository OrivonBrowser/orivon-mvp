// Every change to the registry. Each takes the entries and answers the entries after the change, or why the change
// is refused; nothing here writes a file or reads the clock. A row is addressed by its id and its key.

import type { Integration, IntegrationType, IntegrationWidget, NameGateway, StandardCode } from '../contracts/index.js'
import type { LibraryRef } from './library-ref.js'
import { isolationKeyFromUrl } from '../broker/policy/origin.js'
import { extensionPrincipal, integrationPrincipal } from '../broker/policy/principal.js'
import { parseStandardCode } from '../broker/policy/standard-code.js'
import { BROWSER_SCOPE, DEFAULTED_TYPES, KEY_KIND_BY_TYPE, ONE_LIST_TYPES, entriesOf, entriesOfType, findEntry, groupOf, keysOf, OTHER_NAMES_KEY, isEngineRow, pageKey, scopeOfKey, searchModeOf, statesOf, widgetKey } from './registry-model.js'
import type { EntryRef, EntryState, EntryUse, IntegrationEntry } from './registry-model.js'
import { SHA256, identityOf } from './registry-identity.js'
import { commit, placeList, refOf, takingPlace } from './registry-commit.js'
import { claimIdentityOf, isBuiltIn, landingAt, relandClaim } from './claim-order.js'
import type { IsOwn } from './claim-order.js'
import { engineRowOf, leavesOtherNamesBare, newlyAboveEngine, withInstalledRow } from './engine-order.js'
import { declarationIdOf, declaredRowAt, declaredRowsOf, landingIndex, loadRowEntryId, plainFacts } from './load-rows.js'

export type RegistryRefusal =
  | 'unknown-entry'
  | 'duplicate'
  | 'invalid-entry'
  | 'invalid-principal'
  | 'invalid-position'
  | 'built-in'
  | 'wrong-state'
  | 'no-default'
  | 'not-switchable'
  | 'needs-confirmation'
  | 'engine-needed'
  | 'last-web3-engine'
  | 'last-web2-engine'

export type RegistryEdit =
  | { readonly ok: true, readonly entries: readonly IntegrationEntry[] }
  | { readonly ok: false, readonly reason: RegistryRefusal }

/** A replacement also names the row that was active, so the page can offer the way back. */
export type RegistryReplacement =
  | { readonly ok: true, readonly entries: readonly IntegrationEntry[], readonly replaced: IntegrationEntry | undefined }
  | { readonly ok: false, readonly reason: RegistryRefusal }

/** A built-in the browser ships. `id` is `builtin:<name>`. */
export interface NewBuiltIn {
  readonly builtIn: true
  readonly id: string
  readonly type: IntegrationType
  readonly key: string
  readonly name: string
  readonly provides?: readonly StandardCode[]
  readonly uses?: readonly EntryUse[]
  /** The web hosts a name resolver the browser ships lists as serving its names (`IntegrationEntry.gateways`). */
  readonly gateways?: readonly NameGateway[]
  /** The shared library a `library` row states, by id, version and hash. */
  readonly library?: LibraryRef
  /** Where the row starts when the person has no remembered choice for it; `position` is a place in the one list of a one-list type (`ONE_LIST_TYPES`). */
  readonly state?: EntryState
  readonly position?: number
  /** A row that holds a place and gathers nothing (`IntegrationEntry.placeholder`); it starts Off and cannot be switched. */
  readonly placeholder?: true
  /** The row that stands for the browser's own engine in a group of name resolvers (`IntegrationEntry.engine`); `engineRowOf` describes it. */
  readonly engine?: true
  /** A few words on the list row: the node a built-in works through, the kind of keys an Account holds, the path an Address list derives. */
  readonly note?: string
  /** The id of a mark the build bundles (`IntegrationEntry.icon`); never a path or an address. */
  readonly icon?: string
  /** The id of the provider the browser runs for this row, which answers for it and under which its connection level is read (`IntegrationEntry.provider`). It is bound for a row of `describeBuiltins`; a row another seeder adds is bound by that seeder. */
  readonly provider?: string
  /** The part of the load order a built-in row of data gathering joins, which a row a declaration adds lands by (`IntegrationEntry.place`). */
  readonly place?: 'early' | 'late'
  /**
   * A built-in that runs a bundle of files the browser ships, declared as any integration is: the origin the bundle is served as and its
   * declaration. The row then has the principal, origin and declaration an installed row has, and its host is held to the same seal.
   * `bundleHash` is the hash the build pinned those files under, as an install record holds a site's (`sha256:` and 64 hex characters): the
   * row is judged by it as an installed copy of the same files is. Absent when the build embedded no files, which leaves nothing to judge, unless
   * the declaration is all the integration is (a data type such as a Web3 Score provider): then the row has no files at all, and is judged by its
   * declaration as an installed copy of the same declaration is.
   */
  readonly hosted?: { readonly origin: string, readonly declaration: Integration, readonly declarationHash: string, readonly bundleHash?: string }
  readonly installedAt: number
}

/** An integration the person installed from `origin`, pinned as `declaration`, whose SHA-256 the caller computed. */
export interface NewInstalled {
  readonly builtIn: false
  readonly origin: string
  readonly declaration: Integration
  readonly declarationHash: string
  readonly key: string
  readonly installedAt: number
  /** The row starts idle in an exclusive group though none is active: its key is one an app already takes, which stays with the app until the person answers. */
  readonly idle?: true
  /** A row of the load order that `declaration` brings under an id of its own (`declaredRowsOf`); `key` is its record type. */
  readonly row?: { readonly record: string, readonly id?: string }
}

export type NewEntry = NewBuiltIn | NewInstalled

/** A widget the person added from the site at `origin`, pinned as the site declared it. */
export interface NewWidgetRow {
  readonly origin: string
  readonly widget: IntegrationWidget
  readonly installedAt: number
}

/** An extension the person installed. It is its own principal and no site offered it, so it has an id and nothing to pin: a row of the Extension type, on until the person turns it off. */
export interface NewExtensionRow {
  /** The 32-letter id Chromium derives from the extension's key. */
  readonly id: string
  readonly name: string
  /** The codes its manifest asks for. */
  readonly uses: readonly EntryUse[]
  readonly installedAt: number
  /** The site and the file hash of a copy a Web3site carries; absent for any other. */
  readonly carrier?: { readonly origin: string, readonly hash: string }
  /** The row is added switched off, as for an extension Orivon turned off; a row there already keeps its switch. */
  readonly off?: boolean
}

const MAX_KEY_LENGTH = 128

const done = (entries: readonly IntegrationEntry[]): RegistryEdit => ({ ok: true, entries })
const refuse = (reason: RegistryRefusal): { readonly ok: false, readonly reason: RegistryRefusal } => ({ ok: false, reason })

const WIDGET_KEY = /^widget:[a-z][a-z0-9-]*$/

const PAGE_KEY = /^page:[a-z][a-z0-9-]*$/

function isValidKey (type: IntegrationType, key: string): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return false
  switch (KEY_KIND_BY_TYPE[type]) {
    case 'type': return key === type || (type === 'dashboard' && (WIDGET_KEY.test(key) || PAGE_KEY.test(key)))
    case 'scope': return key === BROWSER_SCOPE || isolationKeyFromUrl(key) === key
    case 'code': return parseStandardCode(key) !== null
    default: return true
  }
}

/** An installed dashboard sees every integration the person installed, so it is never active because nothing else was: only choosing it, after its question, makes it so. A row asked to start idle is the same. */
const startsIdle = (input: NewEntry, type: IntegrationType): boolean => !input.builtIn && (type === 'dashboard' || input.idle === true)

/**
 * Adds a row. An id is one integration of one type, so a row whose id another type already uses is refused. It lands below the last row of its key and never moves one above it, except that a built-in may name the place it starts in,
 * and that a name resolver, installed or built in, lands directly above the engine row of its group, or below it where the internet's DNS answers the namespace (`withInstalledRow`), the group of an installed one getting its
 * engine row first when it has none. An exclusive group's new row is
 * idle unless none is active (an installed dashboard's, and one `idle` asks for, always is), an ordered or additive group's is on, and the first row of a key that keeps a default
 * becomes it. An installed row's principal is built here, and the add is refused when the origin or the id cannot
 * make one, or when the key is not one the declaration lists. A protocol row that names an identity joins the schemes that share it after every row `own` says is the browser's own
 * (`claim-order.ts`), and a row `own` says is the browser's own joins ahead of the others; `own` is what the caller can tell of a row, by default only a built-in.
 */
export function add (entries: readonly IntegrationEntry[], input: NewEntry, own: IsOwn = isBuiltIn): RegistryEdit {
  const type = input.builtIn ? input.type : input.row !== undefined ? 'data-gathering' : input.declaration.type
  if (!isValidKey(type, input.key) || !Number.isFinite(input.installedAt)) return refuse('invalid-entry')
  const identity = identityOf(input, type)
  if (typeof identity === 'string') return refuse(identity)
  const members = entriesOf(entries, type, input.key)
  if (entries.some((entry) => entry.id === identity.id && (entry.key === input.key || entry.type !== type))) return refuse('duplicate')
  if (!input.builtIn && type === 'name-resolution' && !members.some(isEngineRow)) {
    const engine = add(entries, engineRowOf(input.key))
    if (engine.ok) return add(engine.entries, input, own)
  }
  const group = groupOf(type, input.key)
  const started = input.builtIn && input.state !== undefined && statesOf(type, input.key).includes(input.state) ? input.state : undefined
  // A row of the load order an installed declaration brings starts in the mode and joins the part of the order that declaration says.
  const facts = input.builtIn || type !== 'data-gathering' ? undefined : input.row === undefined ? plainFacts(input.declaration, input.key) : declaredRowsOf(input.declaration).find((each) => each.record === input.row?.record && each.rowId === input.row.id)
  const row: IntegrationEntry = {
    ...identity,
    type,
    key: input.key,
    scope: type === 'tunnel' ? scopeOfKey(input.key) : BROWSER_SCOPE,
    state: started ?? facts?.mode ?? (group === 'exclusive' && (startsIdle(input, type) || members.some((member) => member.state === 'on')) ? 'idle' : 'on'),
    order: members.reduce((next, member) => Math.max(next, member.order + 1), 0),
    installedAt: input.installedAt
  }
  if (input.builtIn && input.position !== undefined && ONE_LIST_TYPES.has(type)) {
    const list = entriesOfType(entries, type)
    list.splice(Math.max(0, Math.min(list.length, Math.trunc(input.position))), 0, row)
    return done(placeList(entries, type, list))
  }
  if (facts !== undefined) {
    const list = entriesOfType(entries, type)
    list.splice(landingIndex(list, input.key, facts.place), 0, row)
    return done(placeList(entries, type, list))
  }
  // An installed tunnel of the whole browser lands on top of the person's order, which is the order it is offered in; a built-in that seeds later moves nothing.
  if (!input.builtIn && type === 'tunnel' && input.key === BROWSER_SCOPE) return done(commit(entries, type, input.key, [row, ...members]))
  // A protocol that names an identity joins the person's order of the schemes that share it after the browser's own, so what the browser carries stays first until the person moves a row.
  const claimAt = type === 'protocol' ? landingAt(entriesOfType(entries, type), row, own) : undefined
  if (claimAt !== undefined) {
    const list = entriesOfType(entries, type)
    list.splice(claimAt, 0, row)
    return done(placeList(entries, type, list))
  }
  return done(commit(entries, type, input.key, type === 'name-resolution' && !(input.builtIn && input.engine === true) ? withInstalledRow(members, row) : [...members, row]))
}

/**
 * Adds a widget as a row of the dashboard type under the key `widget:<id>`, on. Its group is additive, so it never
 * replaces the dashboard a new tab opens, and its id (`<origin>#widget:<id>`) is outside the space declarations use.
 */
export function addWidget (entries: readonly IntegrationEntry[], input: NewWidgetRow): RegistryEdit {
  const { origin, widget } = input
  const key = widgetKey(widget.id)
  if (origin.includes('#') || isolationKeyFromUrl(origin) !== origin || !isValidKey('dashboard', key) || widget.name.length === 0 || !Number.isFinite(input.installedAt)) return refuse('invalid-entry')
  const id = `${origin}#${key}`
  if (entries.some((entry) => entry.id === id)) return refuse('duplicate')
  const row: IntegrationEntry = { id, type: 'dashboard', key, origin, builtIn: false, name: widget.name, scope: BROWSER_SCOPE, state: 'on', order: 0, widget, installedAt: input.installedAt }
  // Two sites may give their widgets one id, which makes one key: the rows already under it stay.
  return done(commit(entries, 'dashboard', key, [...entriesOf(entries, 'dashboard', key), row]))
}

const isWidgetRow = (row: IntegrationEntry): boolean => row.type === 'dashboard' && row.widget !== undefined

/**
 * Puts a widget in the place of another widget, whatever their keys; the widgets between them shift one place the other way. The
 * widgets keep the places they held among the other rows, so nothing else moves, and the order the person sees is the order of the list.
 */
export function moveWidget (entries: readonly IntegrationEntry[], id: string, beside: string): RegistryEdit {
  const moved = entries.find((entry) => entry.id === id)
  const target = entries.find((entry) => entry.id === beside)
  if (moved === undefined || target === undefined || !isWidgetRow(moved) || !isWidgetRow(target)) return refuse('unknown-entry')
  if (moved === target) return refuse('invalid-position')
  const slots = entries.flatMap((entry, index) => isWidgetRow(entry) ? [index] : [])
  const sequence = slots.map((index) => entries[index] as IntegrationEntry)
  sequence.splice(sequence.indexOf(moved), 1)
  sequence.splice(sequence.indexOf(target) + (entries.indexOf(moved) < entries.indexOf(target) ? 1 : 0), 0, moved)
  const next = [...entries]
  slots.forEach((index, place) => { next[index] = sequence[place] as IntegrationEntry })
  return done(next)
}

/** The key of every extension row: the Extension type keeps one list. */
const EXTENSION_KEY = 'extension'

/**
 * Adds the row of an installed extension, or renames the one it already has and updates what it uses (and the copy a site
 * carries), leaving its place and its switch where they are. The row's id is the extension's principal, so a row of a site's integration can never be taken
 * for it.
 */
export function addExtension (entries: readonly IntegrationEntry[], input: NewExtensionRow): RegistryEdit {
  const principal = extensionPrincipal(input.id)
  if (principal === null || input.name.length === 0 || !Number.isFinite(input.installedAt)) return refuse('invalid-entry')
  const existing = findEntry(entries, { id: principal, key: EXTENSION_KEY })
  if (existing !== undefined) return done(entries.map((entry) => entry === existing ? { ...entry, name: input.name, uses: input.uses, ...(input.carrier === undefined ? {} : { carrier: input.carrier }) } : entry))
  if (entries.some((entry) => entry.id === principal)) return refuse('duplicate')
  const members = entriesOf(entries, 'extension', EXTENSION_KEY)
  const row: IntegrationEntry = {
    id: principal,
    principal,
    type: 'extension',
    key: EXTENSION_KEY,
    builtIn: false,
    name: input.name,
    scope: BROWSER_SCOPE,
    state: input.off === true ? 'off' : 'on',
    order: members.reduce((next, member) => Math.max(next, member.order + 1), 0),
    uses: input.uses,
    installedAt: input.installedAt,
    ...(input.carrier === undefined ? {} : { carrier: input.carrier })
  }
  return done(commit(entries, 'extension', EXTENSION_KEY, [...members, row]))
}

/** The person's yes to a move above the engine row, which a group the internet's DNS answers asks for. */
export interface MoveOptions {
  readonly confirmed?: boolean
}

/**
 * Moves a row to a place among the rows of its key, counted from 0. In a group of name resolvers the internet's DNS answers (`.com`, every other name), a move
 * that puts an integration above the engine row is refused (`needs-confirmation`) unless `confirmed`, and a confirmed one records that the person placed the row
 * (`enginePlaced`). The group of every other name is never left with its engine row off and nothing above it that answers (`engine-needed`).
 */
export function move (entries: readonly IntegrationEntry[], ref: EntryRef, toIndex: number, options: MoveOptions = {}): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (!Number.isInteger(toIndex) || toIndex < 0) return refuse('invalid-position')
  const before = entriesOf(entries, row.type, row.key)
  const rows = before.filter((member) => member.id !== row.id)
  rows.splice(Math.min(toIndex, rows.length), 0, row)
  if (row.type !== 'name-resolution') return done(commit(entries, row.type, row.key, rows))
  const above = newlyAboveEngine(row.key, before, rows)
  if (above.length > 0 && options.confirmed !== true) return refuse('needs-confirmation')
  if (row.key === OTHER_NAMES_KEY && leavesOtherNamesBare(rows) && !leavesOtherNamesBare(before)) return refuse('engine-needed')
  const placed = new Set(above.map((member) => member.id))
  return done(commit(entries, row.type, row.key, rows.map((member) => placed.has(member.id) ? { ...member, enginePlaced: true as const } : member)))
}

/**
 * Moves a row of a one-list type (`ONE_LIST_TYPES`) to a place among all the rows of its type, counted from 0 among the
 * other rows, whatever their keys. A type whose rows are ordered key by key refuses it: `move` is its edit.
 */
export function moveInList (entries: readonly IntegrationEntry[], ref: EntryRef, toIndex: number): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (!ONE_LIST_TYPES.has(row.type)) return refuse('not-switchable')
  if (!Number.isInteger(toIndex) || toIndex < 0) return refuse('invalid-position')
  const others = entriesOfType(entries, row.type).filter((member) => refOf(member) !== refOf(row))
  others.splice(Math.min(toIndex, others.length), 0, row)
  return done(placeList(entries, row.type, others))
}

export interface SetStateOptions {
  /** An edit Orivon makes to keep a rule, never one the person asked for: a row a revocation list names, or a private window's copy ending with its source. It is turned off whatever that leaves behind: the last search engine on in its mode, or the only row above the engine row of every other name. */
  readonly enforced?: boolean
}

/** Sets a row's state. Turning an exclusive group's row on makes the row that was on idle. The last search engine on in its mode is never turned off, since the address bar always searches with one (`last-web3-engine`, `last-web2-engine`), unless the change is Orivon's own, to keep a rule (`enforced`), which is also never refused for leaving the group of every other name bare (`engine-needed`). */
export function setState (entries: readonly IntegrationEntry[], ref: EntryRef, state: EntryState, options: SetStateOptions = {}): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (row.placeholder === true) return refuse('not-switchable')
  const group = groupOf(row.type, row.key)
  if (!statesOf(row.type, row.key).includes(state) || (isEngineRow(row) && state === 'ask')) return refuse('wrong-state')
  const members = entriesOf(entries, row.type, row.key)
  const rows = members.map((member) => {
    if (member.id === row.id) return member.state === state ? member : { ...member, state }
    return group === 'exclusive' && state === 'on' && member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  if (row.key === OTHER_NAMES_KEY && row.type === 'name-resolution' && options.enforced !== true && leavesOtherNamesBare(rows) && !leavesOtherNamesBare(members)) return refuse('engine-needed')
  const mode = searchModeOf(row)
  if (mode !== undefined && options.enforced !== true && row.state === 'on' && state !== 'on' && !members.some((member) => member.id !== row.id && member.state === 'on' && searchModeOf(member) === mode)) return refuse(mode === 'web3' ? 'last-web3-engine' : 'last-web2-engine')
  const left = group === 'exclusive' && state === 'on' ? members.find((member) => member.id !== row.id && member.state === 'on') : undefined
  return done(commit(entries, row.type, row.key, takingPlace(rows, row, left)))
}

/**
 * Makes a row the default of its key, and turns it on: a default that is off would hand a site nothing. Only a type
 * that keeps a default has one.
 */
export function makeDefault (entries: readonly IntegrationEntry[], ref: EntryRef): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (!DEFAULTED_TYPES.has(row.type)) return refuse('no-default')
  const rows = entriesOf(entries, row.type, row.key).map((member): IntegrationEntry => {
    if (member.id === row.id) return { ...member, state: 'on', isDefault: true }
    if (member.isDefault !== true) return member
    const { isDefault: _, ...rest } = member
    return rest
  })
  return done(commit(entries, row.type, row.key, rows))
}

/**
 * Makes a row the active one of an exclusive group. The row that was active stays installed and idle, one click back,
 * and is named so the page can offer the click.
 */
export function replaceActive (entries: readonly IntegrationEntry[], ref: EntryRef): RegistryReplacement {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (groupOf(row.type, row.key) !== 'exclusive') return refuse('not-switchable')
  const members = entriesOf(entries, row.type, row.key)
  const replaced = members.find((member) => member.state === 'on' && member.id !== row.id)
  const rows = members.map((member) => {
    if (member.id === row.id) return member.state === 'on' ? member : { ...member, state: 'on' as const }
    return member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  return { ok: true, entries: commit(entries, row.type, row.key, takingPlace(rows, row, replaced)), replaced }
}

/**
 * Makes a row the active one of its exclusive key, the build's choice for a key nobody has chosen for yet: when no row of the key is active, or the active row is the key's first built-in (what
 * `backToBuiltIn` hands the key back to). A key whose active row is anything else, an app or an installed integration the person put there or the system's app, stays as it is and the
 * edit changes nothing.
 */
export function takeKeyUnlessChosen (entries: readonly IntegrationEntry[], ref: EntryRef): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (groupOf(row.type, row.key) !== 'exclusive') return refuse('not-switchable')
  const members = entriesOf(entries, row.type, row.key)
  const active = members.find((member) => member.state === 'on')
  if (active !== undefined && active.id !== row.id && active.id !== members.find((member) => member.builtIn)?.id) return done(entries)
  const replaced = replaceActive(entries, ref)
  return replaced.ok ? done(replaced.entries) : replaced
}

/**
 * Hands a key back to what the browser ships. An exclusive group's first built-in becomes the active row, and where
 * the key has none nothing is active, which a link scheme reads as 'Ask each time'. An ordered group's built-ins go
 * back on, above every installed row, except the engine row of a group of name resolvers, which keeps its place and its switch. An additive group has nothing to go back to.
 */
export function backToBuiltIn (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): RegistryEdit {
  const group = groupOf(type, key)
  // A tunnel list has no built-in to go back to: every tunnel on is offered, and the person's order is theirs.
  if (group === 'additive' || type === 'tunnel') return refuse('not-switchable')
  const members = entriesOf(entries, type, key)
  if (group === 'ordered') {
    const sources = members.filter((member) => member.placeholder !== true)
    const builtIns = sources.filter((member) => member.builtIn && !isEngineRow(member)).map((member) => member.state === 'on' ? member : { ...member, state: 'on' as const })
    return done(commit(entries, type, key, [...builtIns, ...members.filter((member) => member.placeholder === true || !member.builtIn || isEngineRow(member))]))
  }
  const target = members.find((member) => member.builtIn)
  const rows = members.map((member) => {
    if (member === target) return member.state === 'on' ? member : { ...member, state: 'on' as const }
    return member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  return done(commit(entries, type, key, rows))
}

/**
 * `entries` without `row`. A group of name resolvers left with only its engine row is dropped with it, except the group of every other name; and the group
 * of every other name whose engine row was off for the sake of the row gets the engine row back on.
 */
function withoutRow (entries: readonly IntegrationEntry[], row: IntegrationEntry): IntegrationEntry[] {
  const members = entriesOf(entries, row.type, row.key)
  const rest = members.filter((member) => member.id !== row.id)
  const builtIn = groupOf(row.type, row.key) === 'exclusive' && row.state === 'on'
    ? rest.find((member) => member.builtIn && member.state === 'idle')
    : undefined
  if (row.type === 'name-resolution' && row.key !== OTHER_NAMES_KEY && rest.every(isEngineRow)) return commit(entries, row.type, row.key, [])
  const kept = rest.map((member) => member === builtIn || (isEngineRow(member) && row.key === OTHER_NAMES_KEY && leavesOtherNamesBare(rest) && !leavesOtherNamesBare(members)) ? { ...member, state: 'on' as const } : member)
  return commit(entries, row.type, row.key, kept)
}

/**
 * Removes an installed row. A built-in is never removed: it is turned off at most. When the row was an exclusive
 * group's active one, the built-in that was idle beside it becomes active again, so removing an integration never
 * leaves a code with nothing behind it.
 */
export function remove (entries: readonly IntegrationEntry[], ref: EntryRef): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (row.builtIn) return refuse('built-in')
  return done(withoutRow(entries, row))
}

/** Removes every row of an installed integration, which is what uninstalling is. Refused whole when the id is a built-in's. */
export function removeIntegration (entries: readonly IntegrationEntry[], id: string): RegistryEdit {
  const rows = entries.filter((entry) => entry.id === id || (!entry.builtIn && declarationIdOf(entry) === id))
  if (rows.length === 0) return refuse('unknown-entry')
  if (rows.some((row) => row.builtIn)) return refuse('built-in')
  return done(rows.reduce<readonly IntegrationEntry[]>((current, row) => withoutRow(current, row), entries))
}

/** The person's answer to 'Allow in private windows', for every row of one integration. A payment has none: it is never available in a private window. */
export function setPrivateWindows (entries: readonly IntegrationEntry[], id: string, allowed: boolean): RegistryEdit {
  if (!entries.some((entry) => entry.id === id)) return refuse('unknown-entry')
  if (entries.some((entry) => entry.id === id && entry.type === 'payment')) return refuse('not-switchable')
  return done(entries.map((entry) => (entry.id === id || (!entry.builtIn && declarationIdOf(entry) === id)) && entry.privateWindows !== allowed ? { ...entry, privateWindows: allowed } : entry))
}

/** The declaration an accepted update moves an installed integration to. */
export interface UpdatedDeclaration {
  readonly origin: string
  readonly declaration: Integration
  /** SHA-256 of `declaration`, which the caller computed. */
  readonly declarationHash: string
  readonly installedAt: number
  /** The new keys whose rows start idle though none is active, as `NewInstalled.idle` says. */
  readonly idleKeys?: readonly string[]
  /** Whether a dashboard declaration is the page its package shows (`isPackagePage`) in the version the update moves to. Unsaid, the row stays what it is. */
  readonly page?: boolean
}

/**
 * Moves the rows of the installed integration `id` to `next`, the declaration the person accepted in an update. A row whose key the
 * new declaration still lists stays where it is, in the state and with the answer to 'Allow in private windows' the person gave it;
 * a key it no longer lists loses its row, and a new key gets one as an install gives it. An integration that is now of another
 * type is a new integration under the same id: every row it had goes, and it is added as an install adds it. `own` is what `add` takes: a scheme the update adds joins after the browser's own claims of its
 * identity and ahead of the others, and the place of every row the update keeps, a person's move of it included, stays.
 */
export function updateDeclaration (entries: readonly IntegrationEntry[], id: string, next: UpdatedDeclaration, own: IsOwn = isBuiltIn): RegistryEdit {
  const rows = entries.filter((entry) => entry.id === id || (!entry.builtIn && declarationIdOf(entry) === id))
  const first = rows.find((entry) => entry.id === id)
  if (first === undefined) return refuse('unknown-entry')
  if (rows.some((row) => row.builtIn)) return refuse('built-in')
  const { declaration, declarationHash, origin, installedAt, idleKeys = [] } = next
  if (integrationPrincipal(origin, declaration.id) !== first.principal || `${origin}#${declaration.id}` !== id) return refuse('invalid-principal')
  if (!SHA256.test(declarationHash)) return refuse('invalid-entry')
  const page = declaration.type === 'dashboard' && (next.page ?? first.key === pageKey(declaration.id))
  const keys = page ? [pageKey(declaration.id)] : keysOf(declaration)
  const changedType = first.type !== declaration.type
  let current: readonly IntegrationEntry[] = entries
  // A row the declaration brings under an id of its own stays while the new declaration still brings it, in the mode the person gave it.
  const declaredNow = (row: IntegrationEntry): ReturnType<typeof declaredRowAt> => row.id === id ? undefined : declaredRowAt(declaration, row.id.slice(id.length), row.key)
  for (const row of rows) if (changedType || (row.id === id ? !keys.includes(row.key) : declaredNow(row) === undefined)) current = withoutRow(current, row)
  current = current.map((entry) => {
    if (changedType || entry.builtIn || (entry.id !== id && declarationIdOf(entry) !== id)) return entry
    return { ...entry, name: entry.id === id ? declaration.name : declaredNow(entry)?.source ?? declaration.name, declaration, declarationHash }
  })
  for (const key of keys) {
    if (!changedType && rows.some((row) => row.id === id && row.key === key)) continue
    const edit = add(current, { builtIn: false, origin, declaration, declarationHash, key, installedAt, ...(idleKeys.includes(key) ? { idle: true as const } : {}) }, own)
    if (!edit.ok) return edit
    current = edit.entries
  }
  for (const facts of declaredRowsOf(declaration)) {
    if (!changedType && rows.some((row) => row.id === loadRowEntryId(origin, declaration.id, facts.record, facts.rowId))) continue
    const edit = add(current, { builtIn: false, origin, declaration, declarationHash, key: facts.record, installedAt, row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }, own)
    if (!edit.ok) return edit
    current = edit.entries
  }
  // A row that now names another identity joins that identity's order as a new row does.
  for (const row of rows) {
    const now = changedType ? undefined : findEntry(current, row)
    if (now !== undefined && claimIdentityOf(now) !== claimIdentityOf(row)) current = relandClaim(current, now, own)
  }
  return done(current)
}
