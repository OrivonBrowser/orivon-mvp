// Reading the triage file. It is untrusted: whoever can write the profile folder can write it. A file that cannot be
// a state this code wrote is refused whole, and the store keeps it aside rather than overwrite it. A choice whose
// principal the caller's check does not accept is dropped, as a decision with a non-canonical origin is elsewhere.

import { parseStandardCode } from '../broker/policy/standard-code.js'
import {
  MAIN_GROUP_ID, MAX_CHOICES, MAX_GROUPS, MAX_OWN_INDEXES, TRIAGE_VERSION, emptyTriageState, isAddressGroupId, isChoiceNaming, isChoicePrincipal, isValidLabel
} from './address-groups.js'
import type { AddressGroup, SiteChoice, TriageState } from './address-groups.js'
import { HARDENED } from './key-list.js'

export interface ParseOptions {
  /** Whether a principal is one main would build. Main passes the broker's principal parser; this package never imports it. */
  readonly acceptPrincipal: (principal: string) => boolean
}

export type ParseRefusal = 'malformed' | 'unsupported-version' | 'shared-index' | 'unknown-group'

/** `dropped` counts the choices left out because their principal was refused. */
export type ParsedTriage =
  | { readonly ok: true, readonly state: TriageState, readonly dropped: number }
  | { readonly ok: false, readonly reason: ParseRefusal }

const MAX_CODES = 64
const GROUP_KEYS = ['id', 'label', 'indexes']
const CHOICE_KEYS = ['principal', 'code', 'groupId', 'listId', 'accountEntryId', 'accountId', 'ownGroupId']
const STATE_KEYS = ['version', 'groups', 'choices', 'next', 'ownIndexes']
const REQUIRED_STATE_KEYS = ['version', 'groups', 'choices', 'next']

class Refusal extends Error {
  readonly reason: ParseRefusal

  constructor (reason: ParseRefusal) {
    super(reason)
    this.reason = reason
  }
}

const malformed = (): never => { throw new Refusal('malformed') }

function record (value: unknown, allowed: readonly string[], required: readonly string[]): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return malformed()
  const keys = Object.keys(value)
  if (keys.some((key) => !allowed.includes(key)) || required.some((key) => !keys.includes(key))) return malformed()
  return value as Record<string, unknown>
}

const isIndex = (value: unknown, limit: number): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0 && value < limit

/** A map from codes to numbers, every key a standard code, built without ever assigning a key the file chose to a prototype. */
function codeMap (value: unknown, limit: number): Record<string, number> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return malformed()
  const entries = Object.entries(value)
  if (entries.length > MAX_CODES) return malformed()
  for (const [code, number] of entries) if (parseStandardCode(code) === null || !isIndex(number, limit)) return malformed()
  return Object.fromEntries(entries) as Record<string, number>
}

/** The own indexes of each code: strictly ascending, so one never repeats, and at most `MAX_OWN_INDEXES` a code. */
function ownIndexMap (value: unknown): Record<string, number[]> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return malformed()
  const entries = Object.entries(value)
  if (entries.length > MAX_CODES) return malformed()
  for (const [code, list] of entries) {
    if (parseStandardCode(code) === null || !Array.isArray(list) || list.length === 0 || list.length > MAX_OWN_INDEXES) return malformed()
    if (!list.every((index, at) => isIndex(index, HARDENED) && (at === 0 || index > (list[at - 1] as number)))) return malformed()
  }
  return Object.fromEntries(entries) as Record<string, number[]>
}

function readGroup (value: unknown): AddressGroup {
  const raw = record(value, GROUP_KEYS, GROUP_KEYS)
  const id = raw.id
  if (!isAddressGroupId(id) || !isValidLabel(raw.label)) return malformed()
  return { id, label: raw.label, indexes: codeMap(raw.indexes, HARDENED) }
}

function readChoice (value: unknown): SiteChoice {
  const raw = record(value, CHOICE_KEYS, ['principal', 'code', 'groupId'])
  const { principal, code, groupId, listId, accountEntryId, accountId, ownGroupId } = raw
  const named = { listId, accountEntryId, accountId } as Pick<SiteChoice, 'listId' | 'accountEntryId' | 'accountId'>
  if (typeof principal !== 'string' || typeof code !== 'string' || parseStandardCode(code) === null || !isAddressGroupId(groupId)) return malformed()
  if (!isChoiceNaming(named)) return malformed()
  if (ownGroupId !== undefined && (!isAddressGroupId(ownGroupId) || ownGroupId === MAIN_GROUP_ID)) return malformed()
  return {
    principal,
    code,
    groupId,
    ...(listId === undefined ? {} : { listId: listId as string }),
    ...(accountEntryId === undefined ? {} : { accountEntryId: accountEntryId as string }),
    ...(accountId === undefined ? {} : { accountId: accountId as string }),
    ...(ownGroupId === undefined ? {} : { ownGroupId })
  }
}

/** Every counter at least one above the highest index a group holds or an own index is, and no index held by two groups or by a group and as an own index. */
function settleCounters (groups: readonly AddressGroup[], counters: Record<string, number>, own: Record<string, number[]>): Record<string, number> {
  const seen = new Set<string>()
  const settled = { ...counters }
  for (const group of groups) {
    for (const [code, index] of Object.entries(group.indexes)) {
      const key = `${code}\n${String(index)}`
      if (seen.has(key)) throw new Refusal('shared-index')
      seen.add(key)
      if ((settled[code] ?? 0) <= index) settled[code] = index + 1
    }
  }
  for (const [code, list] of Object.entries(own)) {
    for (const index of list) {
      if (seen.has(`${code}\n${String(index)}`)) throw new Refusal('shared-index')
      if ((settled[code] ?? 0) <= index) settled[code] = index + 1
    }
  }
  return settled
}

/** The state a file holds, or why it is not one. */
export function parseTriageState (raw: unknown, options: ParseOptions): ParsedTriage {
  try {
    const top = record(raw, STATE_KEYS, REQUIRED_STATE_KEYS)
    if (top.version !== TRIAGE_VERSION) return { ok: false, reason: typeof top.version === 'number' ? 'unsupported-version' : 'malformed' }
    if (!Array.isArray(top.groups) || !Array.isArray(top.choices) || top.groups.length > MAX_GROUPS || top.choices.length > MAX_CHOICES) return malformed()
    const groups = top.groups.map(readGroup)
    if (new Set(groups.map((group) => group.id)).size !== groups.length || !groups.some((group) => group.id === MAIN_GROUP_ID)) return malformed()
    const ownIndexes = top.ownIndexes === undefined ? {} : ownIndexMap(top.ownIndexes)
    const next = settleCounters(groups, codeMap(top.next, HARDENED + 1), ownIndexes)
    const read = top.choices.map(readChoice)
    if (new Set(read.map((choice) => `${choice.principal}\n${choice.code}`)).size !== read.length) return malformed()
    const choices = read.filter((choice) => isChoicePrincipal(choice.principal) && options.acceptPrincipal(choice.principal))
    if (choices.some((choice) => ![choice.groupId, choice.ownGroupId].every((id) => id === undefined || groups.some((group) => group.id === id)))) throw new Refusal('unknown-group')
    return { ok: true, state: { version: TRIAGE_VERSION, groups, choices, next, ...(Object.keys(ownIndexes).length === 0 ? {} : { ownIndexes }) }, dropped: read.length - choices.length }
  } catch (error) {
    if (error instanceof Refusal) return { ok: false, reason: error.reason }
    throw error
  }
}

const isPlain = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * The state to start over with in place of a file that could not be read (a newer version's, or one that is damaged): empty, except that
 * it remembers the indexes the file handed out. The main group keeps the index it had for each code, so the person's main address stays,
 * and every counter is above every index any group of the file holds, so no site is ever given an address another site was given.
 * It reads indexes alone, in a file of any version, and trusts nothing else in it: a value that is not an index, or a code that is not
 * a code, adds nothing.
 */
export function salvagedState (raw: unknown): TriageState {
  const main: Record<string, number> = {}
  const next: Record<string, number> = {}
  const top = isPlain(raw) ? raw : {}
  const count = (code: string, atLeast: number): void => {
    if (Object.hasOwn(next, code) || Object.keys(next).length < MAX_CODES) next[code] = Math.max(next[code] ?? 0, atLeast)
  }
  const codesOf = (value: unknown): Array<[string, number]> => isPlain(value)
    ? Object.entries(value).filter((entry): entry is [string, number] => parseStandardCode(entry[0]) !== null && typeof entry[1] === 'number' && Number.isInteger(entry[1]) && entry[1] >= 0)
    : []
  const held = new Set<string>()
  for (const group of Array.isArray(top.groups) ? top.groups.slice(0, MAX_GROUPS) : []) {
    if (!isPlain(group)) continue
    for (const [code, index] of codesOf(group.indexes)) {
      if (index >= HARDENED) continue
      count(code, index + 1)
      held.add(`${code}\n${String(index)}`)
      if (group.id === MAIN_GROUP_ID && Object.hasOwn(next, code)) main[code] = index
    }
  }
  for (const [code, counter] of codesOf(top.next)) if (counter <= HARDENED) count(code, counter)
  // The own indexes stay, so the balance keeps reading what a refund or the like was sent to; one a group holds is left out, as it is no address of the person's own.
  const own: Record<string, number[]> = {}
  for (const [code, list] of isPlain(top.ownIndexes) ? Object.entries(top.ownIndexes).slice(0, MAX_CODES) : []) {
    if (parseStandardCode(code) === null || !Array.isArray(list)) continue
    const kept = [...new Set(list.slice(0, 1000).filter((index): index is number => typeof index === 'number' && Number.isInteger(index) && index >= 0 && index < HARDENED && !held.has(`${code}\n${String(index)}`)))].sort((a, b) => a - b).slice(0, MAX_OWN_INDEXES)
    if (kept.length === 0) continue
    count(code, (kept[kept.length - 1] as number) + 1)
    if (Object.hasOwn(next, code)) own[code] = kept
  }
  const state = emptyTriageState()
  return { ...state, groups: [{ id: MAIN_GROUP_ID, label: 'Main', indexes: main }], next, ...(Object.keys(own).length === 0 ? {} : { ownIndexes: own }) }
}
