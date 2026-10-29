// Every change to the registry. Each takes the entries and answers the entries after the change, or why the change
// is refused; nothing here writes a file or reads the clock. A row is addressed by its id and its key.

import type { Integration, IntegrationType, StandardCode } from '../contracts/index.js'
import { isolationKeyFromUrl } from '../broker/policy/origin.js'
import { integrationPrincipal } from '../broker/policy/principal.js'
import { parseStandardCode } from '../broker/policy/standard-code.js'
import { BROWSER_SCOPE, DEFAULTED_TYPES, GROUP_BY_TYPE, KEY_KIND_BY_TYPE, STATES_BY_GROUP, entriesOf, findEntry, keysOf, scopeOfKey } from './registry-model.js'
import type { EntryRef, EntryState, EntryUse, IntegrationEntry } from './registry-model.js'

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
}

export type NewEntry = NewBuiltIn | NewInstalled

/** `builtin:<name>`, or `builtin:std-<CODE>` for the module a standard code is defined by, whose codes are upper case. */
const BUILT_IN_ID = /^builtin:[a-z0-9][a-z0-9-]{0,63}$|^builtin:std-[A-Z0-9_]{1,96}$/
const SHA256 = /^[0-9a-f]{64}$/
const MAX_KEY_LENGTH = 128

const done = (entries: readonly IntegrationEntry[]): RegistryEdit => ({ ok: true, entries })
const refuse = (reason: RegistryRefusal): { readonly ok: false, readonly reason: RegistryRefusal } => ({ ok: false, reason })

function isValidKey (type: IntegrationType, key: string): boolean {
  if (typeof key !== 'string' || key.length === 0 || key.length > MAX_KEY_LENGTH) return false
  switch (KEY_KIND_BY_TYPE[type]) {
    case 'type': return key === type
    case 'scope': return key === BROWSER_SCOPE || isolationKeyFromUrl(key) === key
    case 'code': return parseStandardCode(key) !== null
    default: return true
  }
}

/** The rows of one type and key after an edit, renumbered from 0, with the default settled where the type keeps one. */
function settle (type: IntegrationType, rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const numbered = rows.map((row, index) => row.order === index ? row : { ...row, order: index })
  if (!DEFAULTED_TYPES.has(type) || numbered.length === 0) return numbered
  const winner = numbered.find((row) => row.isDefault === true && row.state === 'on') ??
    numbered.find((row) => row.state === 'on') ??
    numbered.find((row) => row.isDefault === true) ??
    numbered[0]
  return numbered.map((row) => {
    if ((row === winner) === (row.isDefault === true)) return row
    const { isDefault: _, ...rest } = row
    return row === winner ? { ...rest, isDefault: true } : rest
  })
}

/** Puts a group's rows back among the others, where the group's rows were, and appends the rows that are new. */
function commit (entries: readonly IntegrationEntry[], type: IntegrationType, key: string, rows: readonly IntegrationEntry[]): IntegrationEntry[] {
  const settled = settle(type, rows)
  const byId = new Map(settled.map((row) => [row.id, row]))
  const placed = new Set<string>()
  const result: IntegrationEntry[] = []
  for (const entry of entries) {
    if (entry.type !== type || entry.key !== key) {
      result.push(entry)
      continue
    }
    const next = byId.get(entry.id)
    if (next === undefined) continue
    result.push(next)
    placed.add(entry.id)
  }
  for (const row of settled) if (!placed.has(row.id)) result.push(row)
  return result
}

type Identity = Pick<IntegrationEntry, 'id' | 'name' | 'builtIn'> &
Pick<Partial<IntegrationEntry>, 'principal' | 'origin' | 'declarationHash' | 'declaration' | 'provides' | 'uses'>

/** Who the new row is, or why it cannot be a row of this type and key. */
function identityOf (input: NewEntry, type: IntegrationType): Identity | RegistryRefusal {
  if (input.builtIn) {
    if (!BUILT_IN_ID.test(input.id) || input.name.length === 0) return 'invalid-entry'
    return {
      id: input.id,
      name: input.name,
      builtIn: true,
      ...(input.provides === undefined ? {} : { provides: input.provides }),
      ...(input.uses === undefined ? {} : { uses: input.uses })
    }
  }
  const { declaration, origin } = input
  const principal = integrationPrincipal(origin, declaration.id)
  if (principal === null) return 'invalid-principal'
  if (!SHA256.test(input.declarationHash) || (type !== 'tunnel' && !keysOf(declaration).includes(input.key))) return 'invalid-entry'
  return { id: `${origin}#${declaration.id}`, name: declaration.name, builtIn: false, principal, origin, declarationHash: input.declarationHash, declaration }
}

/**
 * Adds a row. An id is one integration of one type, so a row whose id another type already uses is refused. It lands below the last row of its key and never moves one above it. An exclusive group's new row is
 * idle unless none is active, an ordered or additive group's is on, and the first row of a key that keeps a default
 * becomes it. An installed row's principal is built here, and the add is refused when the origin or the id cannot
 * make one, or when the key is not one the declaration lists.
 */
export function add (entries: readonly IntegrationEntry[], input: NewEntry): RegistryEdit {
  const type = input.builtIn ? input.type : input.declaration.type
  if (!isValidKey(type, input.key) || !Number.isFinite(input.installedAt)) return refuse('invalid-entry')
  const identity = identityOf(input, type)
  if (typeof identity === 'string') return refuse(identity)
  const members = entriesOf(entries, type, input.key)
  if (entries.some((entry) => entry.id === identity.id && (entry.key === input.key || entry.type !== type))) return refuse('duplicate')
  const row: IntegrationEntry = {
    ...identity,
    type,
    key: input.key,
    scope: type === 'tunnel' ? scopeOfKey(input.key) : BROWSER_SCOPE,
    state: GROUP_BY_TYPE[type] === 'exclusive' && members.some((member) => member.state === 'on') ? 'idle' : 'on',
    order: members.reduce((next, member) => Math.max(next, member.order + 1), 0),
    installedAt: input.installedAt
  }
  return done(commit(entries, type, input.key, [...members, row]))
}

/** Moves a row to a place among the rows of its key, counted from 0. */
export function move (entries: readonly IntegrationEntry[], ref: EntryRef, toIndex: number): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  if (!Number.isInteger(toIndex) || toIndex < 0) return refuse('invalid-position')
  const others = entriesOf(entries, row.type, row.key).filter((member) => member.id !== row.id)
  others.splice(Math.min(toIndex, others.length), 0, row)
  return done(commit(entries, row.type, row.key, others))
}

/** Sets a row's state. Turning an exclusive group's row on makes the row that was on idle. */
export function setState (entries: readonly IntegrationEntry[], ref: EntryRef, state: EntryState): RegistryEdit {
  const row = findEntry(entries, ref)
  if (row === undefined) return refuse('unknown-entry')
  const group = GROUP_BY_TYPE[row.type]
  if (!STATES_BY_GROUP[group].includes(state)) return refuse('wrong-state')
  const rows = entriesOf(entries, row.type, row.key).map((member) => {
    if (member.id === row.id) return member.state === state ? member : { ...member, state }
    return group === 'exclusive' && state === 'on' && member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  return done(commit(entries, row.type, row.key, rows))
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
  if (GROUP_BY_TYPE[row.type] !== 'exclusive') return refuse('not-switchable')
  const members = entriesOf(entries, row.type, row.key)
  const replaced = members.find((member) => member.state === 'on' && member.id !== row.id)
  const rows = members.map((member) => {
    if (member.id === row.id) return member.state === 'on' ? member : { ...member, state: 'on' as const }
    return member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  return { ok: true, entries: commit(entries, row.type, row.key, rows), replaced }
}

/**
 * Hands a key back to what the browser ships. An exclusive group's first built-in becomes the active row, and where
 * the key has none nothing is active, which a link scheme reads as 'Ask each time'. An ordered group's built-ins go
 * back on, above every installed row. An additive group has nothing to go back to.
 */
export function backToBuiltIn (entries: readonly IntegrationEntry[], type: IntegrationType, key: string): RegistryEdit {
  const group = GROUP_BY_TYPE[type]
  if (group === 'additive') return refuse('not-switchable')
  const members = entriesOf(entries, type, key)
  if (group === 'ordered') {
    const builtIns = members.filter((member) => member.builtIn).map((member) => member.state === 'on' ? member : { ...member, state: 'on' as const })
    return done(commit(entries, type, key, [...builtIns, ...members.filter((member) => !member.builtIn)]))
  }
  const target = members.find((member) => member.builtIn)
  const rows = members.map((member) => {
    if (member === target) return member.state === 'on' ? member : { ...member, state: 'on' as const }
    return member.state === 'on' ? { ...member, state: 'idle' as const } : member
  })
  return done(commit(entries, type, key, rows))
}

function withoutRow (entries: readonly IntegrationEntry[], row: IntegrationEntry): IntegrationEntry[] {
  const rest = entriesOf(entries, row.type, row.key).filter((member) => member.id !== row.id)
  const builtIn = GROUP_BY_TYPE[row.type] === 'exclusive' && row.state === 'on'
    ? rest.find((member) => member.builtIn && member.state === 'idle')
    : undefined
  return commit(entries, row.type, row.key, rest.map((member) => member === builtIn ? { ...member, state: 'on' as const } : member))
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
  const rows = entries.filter((entry) => entry.id === id)
  if (rows.length === 0) return refuse('unknown-entry')
  if (rows.some((row) => row.builtIn)) return refuse('built-in')
  return done(rows.reduce<readonly IntegrationEntry[]>((current, row) => withoutRow(current, row), entries))
}

/** The person's answer to 'Allow in private windows', for every row of one integration. A payment has none: it is never available in a private window. */
export function setPrivateWindows (entries: readonly IntegrationEntry[], id: string, allowed: boolean): RegistryEdit {
  if (!entries.some((entry) => entry.id === id)) return refuse('unknown-entry')
  if (entries.some((entry) => entry.id === id && entry.type === 'payment')) return refuse('not-switchable')
  return done(entries.map((entry) => entry.id === id && entry.privateWindows !== allowed ? { ...entry, privateWindows: allowed } : entry))
}

/** The declaration an accepted update moves an installed integration to. */
export interface UpdatedDeclaration {
  readonly origin: string
  readonly declaration: Integration
  /** SHA-256 of `declaration`, which the caller computed. */
  readonly declarationHash: string
  readonly installedAt: number
}

/**
 * Moves the rows of the installed integration `id` to `next`, the declaration the person accepted in an update. A row whose key the
 * new declaration still lists stays where it is, in the state and with the answer to 'Allow in private windows' the person gave it;
 * a key it no longer lists loses its row, and a new key gets one as an install gives it. An integration that is now of another
 * type is a new integration under the same id: every row it had goes, and it is added as an install adds it.
 */
export function updateDeclaration (entries: readonly IntegrationEntry[], id: string, next: UpdatedDeclaration): RegistryEdit {
  const rows = entries.filter((entry) => entry.id === id)
  const first = rows[0]
  if (first === undefined) return refuse('unknown-entry')
  if (rows.some((row) => row.builtIn)) return refuse('built-in')
  const { declaration, declarationHash, origin, installedAt } = next
  if (integrationPrincipal(origin, declaration.id) !== first.principal || `${origin}#${declaration.id}` !== id) return refuse('invalid-principal')
  if (!SHA256.test(declarationHash)) return refuse('invalid-entry')
  const keys = keysOf(declaration)
  const changedType = first.type !== declaration.type
  let current: readonly IntegrationEntry[] = entries
  for (const row of rows) if (changedType || !keys.includes(row.key)) current = withoutRow(current, row)
  current = current.map((entry) => entry.id === id && !changedType ? { ...entry, name: declaration.name, declaration, declarationHash } : entry)
  for (const key of keys) {
    if (!changedType && rows.some((row) => row.key === key)) continue
    const edit = add(current, { builtIn: false, origin, declaration, declarationHash, key, installedAt })
    if (!edit.ok) return edit
    current = edit.entries
  }
  return done(current)
}
