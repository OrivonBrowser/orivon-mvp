// Puts the registry together at start-up from three sources: the installed rows the person's files hold, the built-ins this
// build ships, and what the person chose for each built-in. The files are untrusted, so the result is repaired until the
// groups hold again, as if it had been reached by valid edits.
import { DEFAULTED_TYPES, ONE_LIST_TYPES, STATES_BY_GROUP, allowedInPrivateWindows, entriesOf, entriesOfType, findEntry, groupOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { add } from '../../integrations/registry-edit.js'
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { Principal } from '../../broker/policy/principal.js'
import { MAX_ROWS, choiceOf } from './entry-codec.js'
import type { BuiltInChoice, GroupRef } from './entry-codec.js'
import type { Log } from './stored-file.js'

export const choiceKey = (ref: { readonly id: string, readonly key: string }): string => `${ref.id}\n${ref.key}`

/** The built-in as the browser describes it, standing where the person put it and in the state they chose (a placeholder has none to choose); without a choice, `fresh` is the place `add` gave it. */
function placed (fresh: IntegrationEntry, choice: BuiltInChoice | undefined): IntegrationEntry {
  if (choice === undefined) return fresh
  const { isDefault: _, privateWindows: __, ...rest } = fresh
  const states = STATES_BY_GROUP[groupOf(fresh.type, fresh.key)]
  return {
    ...rest,
    order: choice.order,
    state: states.includes(choice.state) && fresh.placeholder !== true ? choice.state : fresh.state,
    ...(choice.isDefault === true ? { isDefault: true } : {}),
    ...(choice.privateWindows === undefined ? {} : { privateWindows: choice.privateWindows })
  }
}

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

const withoutPlace = ({ position: _, ...rest }: NewBuiltIn): NewBuiltIn => rest

/**
 * `entries` with each of `builtIns` in it. A built-in already there is refreshed from the description, keeping the
 * person's choices; one with a remembered choice stands where that put it; a new one lands below the last row of its key, and in a one-list type
 * that the person ordered it lands right after the nearest built-in that precedes it in the description.
 * A new placeholder takes the place its description names only on a profile with no order of its type yet; a profile that
 * has kept one gains it after the rows it has, so nothing the person ordered moves.
 */
export function withBuiltIns (entries: readonly IntegrationEntry[], builtIns: readonly NewBuiltIn[], choices: ReadonlyMap<string, BuiltInChoice>, log: Log): IntegrationEntry[] {
  let rows = [...entries]
  const fresh: NewBuiltIn[] = []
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
    else if (choice !== undefined) rows.push(placed(row, choice))
    else if (description.placeholder === true && ordered.has(description.type)) fresh.push(withoutPlace(description))
    else fresh.push(description)
  }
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
 * served by its idle built-in until they say otherwise. A group the person left with nothing active is neither, and stays
 * so, because the private window does no more than the person chose.
 */
export function privateView (entries: readonly IntegrationEntry[], handBack: readonly GroupRef[]): IntegrationEntry[] {
  const allowed = entries.filter(allowedInPrivateWindows)
  const promoted = new Map<IntegrationEntry, IntegrationEntry>()
  const keptOut = entries.filter((entry) => entry.builtIn && entry.state === 'on' && !allowedInPrivateWindows(entry))
  for (const { type, key } of [...handBack, ...keptOut]) {
    if (groupOf(type, key) !== 'exclusive') continue
    const members = entriesOf(allowed, type, key)
    const standby = members.some((member) => member.state === 'on') ? undefined : members.find((member) => member.builtIn && member.state === 'idle')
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
