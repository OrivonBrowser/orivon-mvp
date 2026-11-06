// The derivation state the wallet keeps, and the edits that change it. Groups, the per-site choice and one counter per
// code are the whole of it: which Crypto is active, which list is the default and what is idle belong to the registry
// and are never copied here. Every edit takes a state and answers the state after it, or why it refused.

import { parseStandardCode } from '../broker/policy/standard-code.js'
import { HARDENED } from './key-list.js'

export const MAIN_GROUP_ID = 'main'
export const TRIAGE_VERSION = 1

/** The most main addresses a wallet reads per chain. A separate group's indexes start at this value, or at the state's `separateFrom`, so a burst over the main range never holds one. */
export const MAX_ADDRESSES = 20
/** The most indexes one code takes for the person's own receiving. Each is one more address every balance read asks about, and a read has a minute to finish. */
export const MAX_OWN_INDEXES = 100
export const MAX_GROUPS = 10_000
export const MAX_CHOICES = 100_000
const MAX_LABEL = 60
const MAX_GROUP_CODES = 16
const MAX_NAME = 512
const GROUP_ID = /^[a-z0-9][a-z0-9-]{0,39}$/
const HIDDEN_CHARACTERS = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

/** A set of addresses a site or a persona is given. It holds one index for each code it has been asked for. */
export interface AddressGroup {
  readonly id: string
  readonly label: string
  readonly indexes: Readonly<Record<string, number>>
}

/**
 * What one calling Principal was given for one code. The principal is a site's origin or `integration:<origin>#<id>`,
 * the caller itself and never the site it was called for. A missing `listId` or account means the default.
 */
export interface SiteChoice {
  readonly principal: string
  readonly code: string
  readonly groupId: string
  readonly listId?: string
  /** An account is named by its provider's registry id and its own id together: two providers may use one account id. Both are present or neither. */
  readonly accountEntryId?: string
  readonly accountId?: string
  /** The group this caller was given of its own, kept while it is on the main one, so choosing an address of its own again returns to the same address and spends no index. */
  readonly ownGroupId?: string
}

/**
 * The only state the wallet keeps. `next` is the next unused index of each code, one counter shared by every account
 * and every list: an index belongs to one group only, and no counter is ever lowered or reset.
 */
export interface TriageState {
  readonly version: typeof TRIAGE_VERSION
  readonly groups: readonly AddressGroup[]
  readonly choices: readonly SiteChoice[]
  readonly next: Readonly<Record<string, number>>
  /**
   * The indexes of each code taken for an address of the person's own that no group holds (`takeUnusedIndex`), lowest first. The balance
   * reads them beside the main range, so whatever lands there is counted wherever the index is. Left out while a code has none.
   */
  readonly ownIndexes?: Readonly<Record<string, readonly number[]>>
  /**
   * Where a group other than the main one starts counting, in place of `MAX_ADDRESSES`. Left out, it starts there. A state that has
   * no file of its own (a private session's) sets it to a range the profile's counters never reach, so none of its groups can
   * hold an index the profile gave another site. Never written to a file or read from one.
   */
  readonly separateFrom?: number
}

export type TriageRefusal =
  | 'invalid-group'
  | 'invalid-label'
  | 'invalid-code'
  | 'invalid-choice'
  | 'duplicate-group'
  | 'unknown-group'
  | 'exhausted'
  | 'too-many'
  | 'moved'

export type TriageEdit = { readonly ok: true, readonly state: TriageState } | { readonly ok: false, readonly reason: TriageRefusal }
export type GroupAllocation = { readonly ok: true, readonly state: TriageState, readonly group: AddressGroup } | { readonly ok: false, readonly reason: TriageRefusal }

const refuse = (reason: TriageRefusal): { readonly ok: false, readonly reason: TriageRefusal } => ({ ok: false, reason })
const done = (state: TriageState): TriageEdit => ({ ok: true, state })

export function emptyTriageState (separateFrom?: number): TriageState {
  return { version: TRIAGE_VERSION, groups: [{ id: MAIN_GROUP_ID, label: 'Main', indexes: {} }], choices: [], next: {}, ...(separateFrom === undefined ? {} : { separateFrom }) }
}

/** A label the person reads: 1 to 60 characters, trimmed, with no control, bidirectional or separator characters. */
export function isValidLabel (text: unknown): text is string {
  return typeof text === 'string' && text.length > 0 && text.length <= MAX_LABEL && text === text.trim() && !HIDDEN_CHARACTERS.test(text)
}

export const isAddressGroupId = (text: unknown): text is string => typeof text === 'string' && GROUP_ID.test(text)

/** A principal the wallet may key a choice on: any non-empty name that is not an internal caller's. */
export const isChoicePrincipal = (text: unknown): text is string => typeof text === 'string' && text.length > 0 && text.length <= MAX_NAME && !text.startsWith('internal:')

export function groupOf (state: TriageState, groupId: string): AddressGroup | undefined {
  return state.groups.find((group) => group.id === groupId)
}

/** The index a group holds for a code. */
export function indexOf (group: AddressGroup, code: string): number | undefined {
  return Object.hasOwn(group.indexes, code) ? group.indexes[code] : undefined
}

export function counterOf (state: TriageState, code: string): number {
  return Object.hasOwn(state.next, code) ? state.next[code] ?? 0 : 0
}

export function choiceFor (state: TriageState, principal: string, code: string): SiteChoice | undefined {
  return state.choices.find((choice) => choice.principal === principal && choice.code === code)
}

/**
 * Gives a group that lacks one the code's next index. The group must exist and must not hold the code yet. A group other than
 * the main one starts at `MAX_ADDRESSES` (the state's `separateFrom` when it has one), so its address is never among the main range the wallet reads.
 */
function assign (state: TriageState, groupId: string, code: string): TriageEdit {
  const index = groupId === MAIN_GROUP_ID ? counterOf(state, code) : Math.max(counterOf(state, code), state.separateFrom ?? MAX_ADDRESSES)
  if (index >= HARDENED) return refuse('exhausted')
  return done({
    ...state,
    groups: state.groups.map((group) => group.id === groupId ? { ...group, indexes: { ...group.indexes, [code]: index } } : group),
    next: { ...state.next, [code]: index + 1 }
  })
}

/**
 * Makes sure a group holds an index for a code, taking the code's next one when it has none. The main group takes its
 * index before any other group, so the first address of a code is always the main one.
 */
export function ensureIndex (state: TriageState, groupId: string, code: string): TriageEdit {
  const group = groupOf(state, groupId)
  if (group === undefined) return refuse('unknown-group')
  if (parseStandardCode(code) === null) return refuse('invalid-code')
  if (indexOf(group, code) !== undefined) return done(state)
  const main = groupId === MAIN_GROUP_ID ? undefined : groupOf(state, MAIN_GROUP_ID)
  if (main !== undefined && indexOf(main, code) === undefined) {
    const first = assign(state, MAIN_GROUP_ID, code)
    if (!first.ok) return first
    return assign(first.state, groupId, code)
  }
  return assign(state, groupId, code)
}

/** The indexes `takeUnusedIndex` took for a code, lowest first. */
export function ownIndexesOf (state: TriageState, code: string): readonly number[] {
  return state.ownIndexes !== undefined && Object.hasOwn(state.ownIndexes, code) ? state.ownIndexes[code] ?? [] : []
}

/** The indexes a group other than the main one holds for a code: addresses a site was given of its own, which nothing of the person's reads or spends. */
export function separateIndexesOf (state: TriageState, code: string): ReadonlySet<number> {
  return new Set(state.groups.filter((group) => group.id !== MAIN_GROUP_ID).flatMap((group) => indexOf(group, code) ?? []))
}

/** The indexes taken for the person's own receiving that no separate group holds: the ones whose coins the person's payments may spend. */
export function spendableOwnIndexesOf (state: TriageState, code: string): readonly number[] {
  const separate = separateIndexesOf(state, code)
  return ownIndexesOf(state, code).filter((index) => !separate.has(index))
}

/**
 * Takes the code's next unused index for an address that no group holds: the counter moves past it, so no group is ever given it, and
 * the index is kept in `ownIndexes`, so the balance reads it wherever it lies. The edit is kept before the index is used. The index
 * taken is the counter before the edit (`counterOf(state, code) - 1` after it). A code that has taken `MAX_OWN_INDEXES` is refused,
 * never given an address the balance would not read. With `expected`, the index is taken only if it is the counter now: a caller that spelled
 * the address of an index before taking it is refused 'moved' when the counter has run on since.
 */
export function takeUnusedIndex (state: TriageState, code: string, expected?: number): TriageEdit {
  if (parseStandardCode(code) === null) return refuse('invalid-code')
  const index = counterOf(state, code)
  if (index >= HARDENED) return refuse('exhausted')
  if (expected !== undefined && expected !== index) return refuse('moved')
  const taken = ownIndexesOf(state, code)
  if (taken.length >= MAX_OWN_INDEXES) return refuse('too-many')
  return done({ ...state, next: { ...state.next, [code]: index + 1 }, ownIndexes: { ...state.ownIndexes, [code]: [...taken, index] } })
}

/** A new group with an index for each of `codes`: every code's next value, never one a group already holds. */
export function allocateGroup (state: TriageState, input: { readonly id: string, readonly label: string, readonly codes: readonly string[] }): GroupAllocation {
  if (!isAddressGroupId(input.id) || input.id === MAIN_GROUP_ID) return refuse('invalid-group')
  if (!isValidLabel(input.label)) return refuse('invalid-label')
  if (input.codes.length > MAX_GROUP_CODES || new Set(input.codes).size !== input.codes.length || !input.codes.every((code) => parseStandardCode(code) !== null)) return refuse('invalid-code')
  if (groupOf(state, input.id) !== undefined) return refuse('duplicate-group')
  if (state.groups.length >= MAX_GROUPS) return refuse('too-many')
  let current: TriageState = { ...state, groups: [...state.groups, { id: input.id, label: input.label, indexes: {} }] }
  for (const code of input.codes) {
    const edit = ensureIndex(current, input.id, code)
    if (!edit.ok) return edit
    current = edit.state
  }
  return { ok: true, state: current, group: groupOf(current, input.id) as AddressGroup }
}

export function renameGroup (state: TriageState, groupId: string, label: string): TriageEdit {
  if (!isValidLabel(label)) return refuse('invalid-label')
  if (groupOf(state, groupId) === undefined) return refuse('unknown-group')
  return done({ ...state, groups: state.groups.map((group) => group.id === groupId ? { ...group, label } : group) })
}

/**
 * Records what a calling Principal was given for a code, replacing its earlier choice, and gives the chosen group an
 * index for the code when it has none. A change of list or account keeps the group, so it keeps the index.
 */
export function setSiteChoice (state: TriageState, choice: SiteChoice): TriageEdit {
  if (!isChoicePrincipal(choice.principal) || parseStandardCode(choice.code) === null || !isChoiceNaming(choice)) return refuse('invalid-choice')
  const indexed = ensureIndex(state, choice.groupId, choice.code)
  if (!indexed.ok) return indexed
  const others = indexed.state.choices.filter((existing) => existing.principal !== choice.principal || existing.code !== choice.code)
  if (others.length >= MAX_CHOICES) return refuse('too-many')
  const { principal, code, groupId, listId, accountEntryId, accountId, ownGroupId } = choice
  if (ownGroupId !== undefined && (!isAddressGroupId(ownGroupId) || ownGroupId === MAIN_GROUP_ID || groupOf(indexed.state, ownGroupId) === undefined)) return refuse('invalid-choice')
  const stored: SiteChoice = { principal, code, groupId, ...(ownGroupId === undefined || groupId !== MAIN_GROUP_ID ? {} : { ownGroupId }), ...(listId === undefined ? {} : { listId }), ...(accountEntryId === undefined || accountId === undefined ? {} : { accountEntryId, accountId }) }
  return done({ ...indexed.state, choices: [...others, stored] })
}

/** Whether the optional names of a choice are bounded strings, and the account is named by both parts or neither. */
export function isChoiceNaming (choice: Pick<SiteChoice, 'listId' | 'accountEntryId' | 'accountId'>): boolean {
  const names = [choice.listId, choice.accountEntryId, choice.accountId]
  return names.every((name) => name === undefined || (typeof name === 'string' && name.length > 0 && name.length <= MAX_NAME)) &&
    (choice.accountEntryId === undefined) === (choice.accountId === undefined)
}

/** Drops every choice of one principal. Groups and counters stay: what was handed out stays used. */
export function forgetSite (state: TriageState, principal: string): TriageState {
  return { ...state, choices: state.choices.filter((choice) => choice.principal !== principal) }
}

export function forgetAllSites (state: TriageState): TriageState {
  return { ...state, choices: [] }
}

/** Drops the choices that name an account. Groups and counters stay, so importing the same phrase again does not restart at 0. */
export function forgetAccountChoices (state: TriageState, accountEntryId: string, accountId: string): TriageState {
  return { ...state, choices: state.choices.filter((choice) => choice.accountEntryId !== accountEntryId || choice.accountId !== accountId) }
}
