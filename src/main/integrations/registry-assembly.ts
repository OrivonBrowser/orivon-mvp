// Puts the registry together at start-up from three sources: the installed rows the person's files hold, the built-ins this
// build ships, and what the person chose for each built-in. The files are untrusted, so the result is repaired until the
// groups hold again, as if it had been reached by valid edits.
import { DEFAULTED_TYPES, ONE_LIST_TYPES, allowedInPrivateWindows, entriesOf, entriesOfType, findEntry, groupOf, statesOf } from '../../integrations/registry-model.js'
import type { EntryState, IntegrationEntry } from '../../integrations/registry-model.js'
import { isBuiltIn, shippedRow } from '../../integrations/claim-order.js'
import type { IsOwn } from '../../integrations/claim-order.js'
import { add, move, setPrivateWindows, setState } from '../../integrations/registry-edit.js'
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_ROWS, choiceOf } from './entry-codec.js'
import type { BuiltInChoice, GroupRef } from './entry-codec.js'
import type { Log } from './stored-file.js'
import type { CarriedSetting } from '../shipped-bundle/packet.js'
import { loadEntryId } from '../../protocols/resolution/load-order.js'

export const choiceKey = (ref: { readonly id: string, readonly key: string }): string => `${ref.id}\n${ref.key}`

/** The built-in as the browser describes it, standing where the person put it and in the state they chose (a placeholder has none to choose); without a choice, `fresh` is the place `add` gave it. */
function placed (fresh: IntegrationEntry, choice: BuiltInChoice | undefined): IntegrationEntry {
  if (choice === undefined) return fresh
  const { isDefault: _, privateWindows: __, ...rest } = fresh
  const states = statesOf(fresh.type, fresh.key)
  return {
    ...rest,
    order: choice.order,
    state: states.includes(choice.state) && fresh.placeholder !== true ? choice.state : fresh.state,
    ...(choice.isDefault === true ? { isDefault: true } : {}),
    ...(choice.privateWindows === undefined ? {} : { privateWindows: choice.privateWindows })
  }
}

/** A built-in tunnel kept as `idle`: an earlier build wrote it, whose tunnels could not be moved, so its place is no choice of the person's and it lands below what they added. */
const placedByNobody = (row: IntegrationEntry, choice: BuiltInChoice): boolean => row.type === 'tunnel' && choice.state === 'idle'

/** The place right after the nearest built-in of the same list that comes before `description` by its place and is in `rows` (the start when none is). */
function afterNearest (rows: readonly IntegrationEntry[], builtIns: readonly NewBuiltIn[], description: NewBuiltIn): NewBuiltIn {
  if (description.position === undefined || !ONE_LIST_TYPES.has(description.type)) return description
  const list = entriesOfType(rows, description.type)
  const before = builtIns.filter((each) => each.type === description.type && each.placeholder !== true && each.position !== undefined && each.position < (description.position as number))
  for (const each of before.sort((a, b) => (b.position as number) - (a.position as number))) {
    const index = list.findIndex((row) => row.id === each.id)
    if (index >= 0) return { ...description, position: index + 1 }
  }
  return { ...description, position: 0 }
}

/** A row an earlier build kept under a plain id and the id of the row that took over from it: the id the earlier row had, and the registry's id for the row that holds its place now. */
export interface CarriedRow {
  readonly from: string
  /** The earlier row's id in the registry, when it was not a row of the load order. */
  readonly entry?: string
  readonly to: string
  /** The earlier row's private windows choice goes with its mode (a `BuiltInCarry`); a row of the load order had none. */
  readonly privateWindows?: true
  /** The retired setting that switched the row's service, when the earlier build had one (`RowCarry.setting`). */
  readonly setting?: CarriedSetting
}

/** The mode a person's order gives a row that took over from an earlier one, with what says which earlier row it took over from. */
export interface EarlierMode {
  readonly carry: CarriedRow
  readonly mode: EntryState
}

/** The type of the rows a kept load order names: `carriedModes` reads a kept choice by its id alone. */
const EARLIER_ROW_TYPE = 'data-gathering'
/** The types of the rows that take over from a built-in one. */
const CARRIED_TYPES: ReadonlySet<IntegrationEntry['type']> = new Set([EARLIER_ROW_TYPE, 'payment', 'ai-agent'])

/**
 * `remembered` with each of `kept` as the choice the person made for the earlier row it took over from, in place of any choice already kept for that row: an order the settings
 * file still holds is read after what an earlier build kept and overrides it. Only the mode is kept; the place is the row's own, once it arrives.
 */
export function withEarlierModes (remembered: ReadonlyMap<string, BuiltInChoice>, kept: readonly EarlierMode[]): ReadonlyMap<string, BuiltInChoice> {
  const ids = new Set(kept.map(({ carry }) => loadEntryId(carry.from)))
  const next = new Map([...remembered].filter(([, choice]) => !ids.has(choice.id)))
  for (const { carry, mode } of kept) {
    const choice: BuiltInChoice = { id: loadEntryId(carry.from), key: EARLIER_ROW_TYPE, order: 0, state: mode }
    next.set(choiceKey(choice), choice)
  }
  return next
}

/**
 * `rows` with the mode the person kept for each earlier row given to the row that took over from it, and `remembered` without the choices that were given: the
 * carry happens once, and what the person sets afterwards is never overwritten. A row that took over and is not in `rows` yet, a choice that is not there, and a mode the
 * row does not allow leave both as they are. A payment row also takes the earlier place, as the facilitators are asked in that order; a row of another carried type lands
 * where its declaration says.
 */
export function carriedModes (rows: readonly IntegrationEntry[], remembered: ReadonlyMap<string, BuiltInChoice>, carries: readonly CarriedRow[]): { readonly rows: readonly IntegrationEntry[], readonly remembered: ReadonlyMap<string, BuiltInChoice>, readonly carried: number } {
  let next = rows
  let kept = remembered
  let carried = 0
  for (const { from, entry: earlier = loadEntryId(from), to, privateWindows } of carries) {
    const choice = [...kept.values()].find((each) => each.id === earlier)
    const target = next.find((entry) => entry.id === to && !entry.builtIn && CARRIED_TYPES.has(entry.type))
    if (choice === undefined || target === undefined) continue
    const set = setState(next, target, choice.state)
    if (!set.ok) continue
    next = set.entries
    if (privateWindows === true && choice.privateWindows !== undefined) {
      const allowed = setPrivateWindows(next, to, choice.privateWindows)
      if (allowed.ok) next = allowed.entries
    }
    // A payment row's place is the order the facilitators are asked in, so it goes with the row; the other carried types keep no place.
    if (target.type === 'payment') {
      const placedAt = move(next, target, choice.order)
      if (placedAt.ok) next = placedAt.entries
    }
    kept = new Map([...kept].filter(([, each]) => each !== choice))
    carried += 1
  }
  return { rows: next, remembered: kept, carried }
}

const withoutPlace = ({ position: _, ...rest }: NewBuiltIn): NewBuiltIn => rest

/**
 * `rows` with `row`, a built-in the person kept a place for, added where that place is among the rows of its type and key now. An installed row added to the key while the built-in was not described numbered the key's rows by
 * the rows then there, so the kept place can equal the number of a row that stood after the built-in, and a tie is read by the row's position in the list. When one does, the rows from that number on move one place down, so the
 * built-in answers first: nothing installed answers before a built-in that stood before it. The built-ins of one group are added in the order of their kept places (`inKeptPlaces`), so a row moved down is never one the person kept before it. A one-list type
 * is numbered along its whole list (`repaired`), so the place is read among every row of the type, whatever its key.
 */
function withPlaced (rows: readonly IntegrationEntry[], row: IntegrationEntry): IntegrationEntry[] {
  const later = (ONE_LIST_TYPES.has(row.type) ? entriesOfType(rows, row.type) : entriesOf(rows, row.type, row.key)).filter((member) => member.order >= row.order)
  if (!later.some((member) => member.order === row.order)) return [...rows, row]
  const moved = new Set(later.map(choiceKey))
  return [...rows.map((entry) => moved.has(choiceKey(entry)) ? { ...entry, order: entry.order + 1 } : entry), row]
}

/** The rows a kept place is read among: every row of a one-list type (`ONE_LIST_TYPES`), whatever its key, and for any other type the rows of one key. */
const keptGroup = (row: IntegrationEntry): string => ONE_LIST_TYPES.has(row.type) ? row.type : `${row.type}\n${row.key}`

/** `kept` with the rows of each group (`keptGroup`) in the order of their kept places; the groups stay in the order their first row came. */
function inKeptPlaces (kept: readonly IntegrationEntry[]): IntegrationEntry[] {
  const first = new Map<string, number>()
  for (const [index, row] of kept.entries()) if (!first.has(keptGroup(row))) first.set(keptGroup(row), index)
  const start = (row: IntegrationEntry): number => first.get(keptGroup(row)) ?? 0
  return [...kept].sort((a, b) => start(a) - start(b) || a.order - b.order)
}

/** `rows` with the placed rows of `kept` after the others, the rows of each type and key together in their places and the keys in the order the description gave them, so the registry's order across keys is the description's however the places were read. */
function inDescriptionKeys (rows: readonly IntegrationEntry[], kept: readonly IntegrationEntry[]): IntegrationEntry[] {
  const placedKeys = new Set(kept.map(choiceKey))
  const first = new Map<string, number>()
  for (const [index, row] of kept.entries()) if (!first.has(`${row.type}\n${row.key}`)) first.set(`${row.type}\n${row.key}`, index)
  const start = (row: IntegrationEntry): number => first.get(`${row.type}\n${row.key}`) ?? 0
  const placed = rows.filter((row) => placedKeys.has(choiceKey(row))).sort((a, b) => start(a) - start(b) || a.order - b.order)
  return [...rows.filter((row) => !placedKeys.has(choiceKey(row))), ...placed]
}

/**
 * `entries` with each of `builtIns` in it. A built-in already there is refreshed from the description, keeping the
 * person's choices; one with a remembered choice stands where that put it (`withPlaced`); a new one lands below the last row of its key, and in a one-list type
 * that the person ordered it lands right after the nearest built-in that precedes it in the description.
 * A new placeholder takes the place its description names only on a profile with no order of its type yet; a profile that
 * has kept one gains it after the rows it has, so nothing the person ordered moves.
 */
export function withBuiltIns (entries: readonly IntegrationEntry[], builtIns: readonly NewBuiltIn[], choices: ReadonlyMap<string, BuiltInChoice>, log: Log): IntegrationEntry[] {
  let rows = [...entries]
  const fresh: NewBuiltIn[] = []
  const kept: IntegrationEntry[] = []
  const ordered = new Set(builtIns.filter((each) => each.placeholder !== true && choices.has(choiceKey(each))).map((each) => each.type))
  for (const description of builtIns) {
    const made = add([], description)
    const row = made.ok ? made.entries[0] : undefined
    if (row === undefined) {
      log(`[integrations] the built-in ${description.id} (${description.key}) is not a valid row and was left out`)
      continue
    }
    const existing = findEntry(rows, row)
    const choice = existing === undefined ? choices.get(choiceKey(row)) : choiceOf(existing)
    if (existing !== undefined) rows = rows.map((each) => each === existing ? placed(row, choice) : each)
    else if (choice !== undefined && !placedByNobody(row, choice)) kept.push(placed(row, choice))
    else if (description.placeholder === true && ordered.has(description.type)) fresh.push(withoutPlace(description))
    else fresh.push(description)
  }
  for (const row of inKeptPlaces(kept)) rows = withPlaced(rows, row)
  rows = inDescriptionKeys(rows, kept)
  for (const description of fresh) {
    const added = add(rows, description.placeholder === true || !ordered.has(description.type) ? description : afterNearest(rows, builtIns, description))
    if (added.ok) rows = [...added.entries]
  }
  return repaired(rows)
}

/**
 * The groups of a file read from disk, made to hold: one active row of an exclusive group, one default of a key that keeps one.
 * `closeLists: false` leaves the numbering of a one-list type to a later call, for rows that are not yet the whole list.
 */
export function repaired (entries: readonly IntegrationEntry[], options: { readonly closeLists?: boolean } = {}): IntegrationEntry[] {
  const groups = new Set(entries.map((entry) => `${entry.type}\n${entry.key}`))
  const fixed = new Map<IntegrationEntry, IntegrationEntry>()
  for (const group of groups) {
    const [type, key] = group.split('\n') as [IntegrationEntry['type'], string]
    const rows = entriesOf(entries, type, key)
    if (groupOf(type, key) === 'exclusive') {
      for (const row of rows.filter((each) => each.state === 'on').slice(1)) fixed.set(row, { ...row, state: 'idle' })
    }
    if (DEFAULTED_TYPES.has(type)) {
      for (const row of rows.filter((each) => each.isDefault === true).slice(1)) {
        const { isDefault: _, ...rest } = row
        fixed.set(row, rest)
      }
    }
  }
  // A one-list type is numbered along its whole list, whatever numbers a file held: ties and gaps close, in the order the numbers and then the file give.
  for (const type of options.closeLists === false ? [] : ONE_LIST_TYPES) {
    for (const [index, row] of entriesOfType(entries, type).entries()) {
      if (row.order !== index) fixed.set(row, { ...(fixed.get(row) ?? row), order: index })
    }
  }
  return entries.map((entry) => fixed.get(entry) ?? entry)
}

/**
 * What a private session runs: the rows the person let in. A group in `handBack` lost the installed row the person had
 * active, and a group whose active built-in is kept out of private windows by its own switch lost that row too; each is
 * served by its idle built-in (or row `own` names) until they say otherwise. A group the person left with nothing active is neither, and stays
 * so, because the private window does no more than the person chose.
 */
export function privateView (entries: readonly IntegrationEntry[], handBack: readonly GroupRef[], own: IsOwn = isBuiltIn): IntegrationEntry[] {
  const allowed = entries.filter(allowedInPrivateWindows)
  const promoted = new Map<IntegrationEntry, IntegrationEntry>()
  const keptOut = entries.filter((entry) => entry.builtIn && entry.state === 'on' && !allowedInPrivateWindows(entry))
  for (const { type, key } of [...handBack, ...keptOut]) {
    if (groupOf(type, key) !== 'exclusive') continue
    const members = entriesOf(allowed, type, key)
    const standby = members.some((member) => member.state === 'on') ? undefined : shippedRow(members, own, (member) => member.state === 'idle')
    if (standby !== undefined) promoted.set(standby, { ...standby, state: 'on' })
  }
  return allowed.map((entry) => promoted.get(entry) ?? entry)
}

/** The built-in Account rows among `entries` that a private window leaves out because the person did not allow them there. A row that is off is not named. */
export function builtInAccountsKeptOut (entries: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
  return entries.filter((entry) => entry.type === 'account' && entry.builtIn && entry.state !== 'off' && !allowedInPrivateWindows(entry))
}

/**
 * `rows` with each row of a stopped integration (one whose publisher the person has yet to accept) switched off, as everything
 * that reads the registry sees it; the same array when none is stopped. The launch's read of the file does not apply it: a
 * row that is off is mapped, so a stop changes no namespace the launch maps.
 */
export function withStops (rows: readonly IntegrationEntry[], stops: ReadonlySet<Principal>): readonly IntegrationEntry[] {
  if (stops.size === 0 || !rows.some((entry) => entry.principal !== undefined && stops.has(entry.principal) && entry.state !== 'off')) return rows
  return rows.map((entry) => entry.principal !== undefined && stops.has(entry.principal) && entry.state !== 'off' ? { ...entry, state: 'off' as const } : entry)
}

/**
 * The choices to write: those of the built-ins now in `entries`, then the remembered ones for built-ins this build did not
 * describe this time, so a row that is absent for a while (a browser that no longer ships it, one switched off by the
 * environment) is back where the person left it when it returns.
 */
export function choicesToKeep (entries: readonly IntegrationEntry[], remembered: ReadonlyMap<string, BuiltInChoice>): BuiltInChoice[] {
  const current = entries.filter((entry) => entry.builtIn).map(choiceOf)
  const present = new Set(current.map(choiceKey))
  const absent = [...remembered.values()].filter((choice) => !present.has(choiceKey(choice)))
  return [...current, ...absent].slice(0, MAX_ROWS)
}
