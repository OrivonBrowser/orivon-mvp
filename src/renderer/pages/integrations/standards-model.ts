// The Standards list as the page works it out, with no DOM: the group each code belongs to, a row's facts for the table (its code, meaning,
// package, origin and status), the filter and the sort, what each group card and "How it decides" say, and which code the PATH strip reads.
// Pure over the rows the page holds and the packages main sent; `views/standards.ts` draws it.
import { isTried } from './path-model.js'
import type { IntegrationRow, PackageCard, Snapshot, StandardHolders, StandardModuleFacts } from './types.js'

/** The groups the browser's own codes fall into, in the order the page draws their cards. */
export const STANDARD_GROUPS = ['Networks', 'Names', 'Money', 'Accounts', 'Storage', 'Data and agents'] as const
export type KnownGroup = (typeof STANDARD_GROUPS)[number]

/** The group of a code the table below does not list: a site's own standard, or a code this build defines and the table has not caught up with. */
export const OTHER_GROUP = 'Other'
export type StandardGroup = KnownGroup | typeof OTHER_GROUP

/**
 * The group a module belongs to, by the integration type that implements its code, the kind of node it defines and who may ask for it:
 * a network node of a chain is a Network, one of a network a Storage, a price source Money, and one of any other kind a Network when only the
 * browser asks for it and Data and agents when a page may; an account or a crypto is an Account; the browser's own answers (`coreAnswered`) are Data and agents
 * and the rest of the core's codes, which only the browser asks for, are Accounts. A kind this table does not list falls in Other.
 */
export function groupOfModule (module: StandardModuleFacts): StandardGroup {
  switch (module.kind) {
    case 'network-node':
      switch (module.nodeKind) {
        case 'chain': return 'Networks'
        case 'network': return 'Storage'
        case 'price': return 'Money'
        default: return module.browserOnly === true ? 'Networks' : 'Data and agents'
      }
    case 'crypto':
    case 'account': return 'Accounts'
    case 'name-resolution':
    case 'protocol': return 'Names'
    case 'payment':
    case 'link-scheme': return 'Money'
    case 'data-gathering':
    case 'web3-score': return 'Data and agents'
    case 'core': return module.coreAnswered === true ? 'Data and agents' : module.browserOnly === true ? 'Accounts' : OTHER_GROUP
    default: return OTHER_GROUP
  }
}

/** The group of a standard's row: its module's, or Other for a code no module of the browser defines (an installed code). */
export const groupOfRow = (row: IntegrationRow): StandardGroup => row.module === undefined ? OTHER_GROUP : groupOfModule(row.module)

const BUILT_IN_WORDS = 'Built in'

/** The package that holds a standard's row, as the packages main sent name it. */
export interface PackageRef {
  readonly name: string
  readonly title: string
}

export type StandardStatus = 'On' | 'Off' | 'Turned off'

/** One row of the table. */
export interface StandardFact {
  readonly row: IntegrationRow
  readonly code: string
  readonly group: StandardGroup
  /** What the standard's module calls itself. */
  readonly meaning: string
  /** Null while the packages have not been read, and for a row no package holds. */
  readonly package: PackageRef | null
  /** "Built in", or the site that offered it. */
  readonly origin: string
  readonly on: boolean
  /** Orivon turned the standard off: it has no switch and is never turned on from here. */
  readonly locked: boolean
  readonly status: StandardStatus
  /** Who still holds a grant of a standard that is off, which the switch stopped; null for a standard that is on and for one nobody holds. */
  readonly held: StandardHolders | null
  /** Its place in the natural order: by group, then by code. */
  readonly at: number
}

const codePoints = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0

const groupRank = (group: StandardGroup): number => group === OTHER_GROUP ? STANDARD_GROUPS.length : STANDARD_GROUPS.indexOf(group)

/** The code a row defines: the one main sent, else its name, so a row that carries none is still told apart. */
export const codeOfRow = (row: IntegrationRow): string => row.code ?? row.name

function statusOf (row: IntegrationRow): StandardStatus {
  if (row.turnedOff !== undefined) return 'Turned off'
  return isTried(row) ? 'On' : 'Off'
}

const countOf = (count: number, noun: string): string => `${String(count)} ${noun}${count === 1 ? '' : 's'}`

/** The line under the row of a standard that is off and still held: who the switch stopped, "Stopped for 2 sites and 1 integration holding a grant of it." */
export function heldWords (held: StandardHolders): string {
  const who = [held.sites > 0 ? countOf(held.sites, 'site') : null, held.integrations > 0 ? countOf(held.integrations, 'integration') : null].filter((part) => part !== null)
  return `Stopped for ${who.join(' and ')} holding a grant of it.`
}

/** The facts of every standard's row, in the natural order. `cards` are the packages main sent; an empty list leaves each package unknown. */
export function standardFacts (snapshot: Snapshot, cards: readonly PackageCard[]): StandardFact[] {
  const packageOf = new Map<string, PackageRef>()
  for (const card of cards) {
    for (const member of card.members) {
      if (member.type === 'standard' && member.entry !== undefined && !packageOf.has(member.entry)) packageOf.set(member.entry, { name: card.name, title: card.title })
    }
  }
  const unordered = snapshot.rows.filter((row) => row.type === 'standard').map((row) => {
    const code = codeOfRow(row)
    const status = statusOf(row)
    return {
      row,
      code,
      group: groupOfRow(row),
      meaning: row.name,
      package: packageOf.get(row.id) ?? null,
      origin: row.builtIn ? BUILT_IN_WORDS : row.site ?? '',
      on: status === 'On',
      locked: row.turnedOff !== undefined,
      status,
      held: status === 'On' ? null : row.held ?? null
    }
  })
  return unordered
    .sort((a, b) => groupRank(a.group) - groupRank(b.group) || codePoints(a.code, b.code))
    .map((fact, at) => ({ ...fact, at }))
}

export type SortKey = 'group' | 'code' | 'meaning' | 'package' | 'origin' | 'status'
export type SortDir = 'ascending' | 'descending'

/** What the person asked of the table: the words typed, the group chosen, and the column pressed. */
export interface StandardsQuery {
  readonly text: string
  readonly group: StandardGroup | null
  readonly sort: SortKey
  readonly dir: SortDir
}

export const DEFAULT_QUERY: StandardsQuery = { text: '', group: null, sort: 'group', dir: 'ascending' }

/** The columns that sort, in the order the head draws them, with the words on their heads. */
export const SORT_COLUMNS: ReadonlyArray<{ readonly key: SortKey, readonly label: string }> = [
  { key: 'group', label: 'Group' },
  { key: 'code', label: 'Standard' },
  { key: 'meaning', label: 'Meaning' },
  { key: 'package', label: 'Package' },
  { key: 'origin', label: 'Origin' },
  { key: 'status', label: 'Status' }
]

/** Whether the table is narrowed by a word or a group. */
export const isFiltered = (query: StandardsQuery): boolean => query.text.trim() !== '' || query.group !== null

/** A press on a column's head: its first press sorts it ascending, the next one descending, and a press on another column starts that one ascending. */
export const sortedBy = (query: StandardsQuery, key: SortKey): StandardsQuery =>
  ({ ...query, sort: key, dir: query.sort === key && query.dir === 'ascending' ? 'descending' : 'ascending' })

/** The `aria-sort` of a column's head. */
export const ariaSortOf = (query: StandardsQuery, key: SortKey): SortDir | 'none' => query.sort === key ? query.dir : 'none'

/** "Sorted by Group, ascending". */
export function sortedWords (query: StandardsQuery): string {
  const label = SORT_COLUMNS.find((column) => column.key === query.sort)?.label ?? 'Group'
  return `Sorted by ${label}, ${query.dir}`
}

const COMPARE: Readonly<Record<SortKey, (a: StandardFact, b: StandardFact) => number>> = {
  group: (a, b) => a.at - b.at,
  code: (a, b) => codePoints(a.code, b.code),
  meaning: (a, b) => codePoints(a.meaning.toLowerCase(), b.meaning.toLowerCase()) || a.at - b.at,
  package: (a, b) => codePoints((a.package?.title ?? '').toLowerCase(), (b.package?.title ?? '').toLowerCase()) || a.at - b.at,
  origin: (a, b) => codePoints(a.origin.toLowerCase(), b.origin.toLowerCase()) || a.at - b.at,
  status: (a, b) => Number(!a.on) - Number(!b.on) || a.at - b.at
}

/** The facts the table shows: those of the chosen group whose code, meaning or group holds what was typed, sorted as asked. */
export function shownFacts (facts: readonly StandardFact[], query: StandardsQuery): StandardFact[] {
  const words = query.text.trim().toLowerCase()
  const sign = query.dir === 'ascending' ? 1 : -1
  return facts
    .filter((fact) => (query.group === null || fact.group === query.group) && (words === '' || `${fact.code} ${fact.meaning} ${fact.group}`.toLowerCase().includes(words)))
    .sort((a, b) => sign * COMPARE[query.sort](a, b))
}

/** What one group card says. */
export interface GroupSummary {
  readonly name: StandardGroup
  readonly on: number
  readonly total: number
  /** "5 of 6 on". */
  readonly words: string
  readonly percent: number
  /** The codes of the group that are off and may be turned on from here: the card's "Turn all on" asks for each. */
  readonly turnable: readonly StandardFact[]
}

const percentOf = (part: number, whole: number): number => whole === 0 ? 0 : Math.round(part / whole * 100)

/** The card of each group that holds a standard: the six in their order, and Other after them when a code falls outside them. */
export function groupSummaries (facts: readonly StandardFact[]): GroupSummary[] {
  const order: readonly StandardGroup[] = [...STANDARD_GROUPS, OTHER_GROUP]
  return order.flatMap((name) => {
    const mine = facts.filter((fact) => fact.group === name)
    if (mine.length === 0) return []
    const on = mine.filter((fact) => fact.on).length
    return [{ name, on, total: mine.length, words: `${String(on)} of ${String(mine.length)} on`, percent: percentOf(on, mine.length), turnable: mine.filter((fact) => !fact.on && !fact.locked) }]
  })
}

/** What "How it decides" says: how many codes are on, as a bar, and the ones that are off in words. */
export interface Decision {
  readonly on: number
  readonly total: number
  /** "32 of 33 on". */
  readonly words: string
  readonly percent: number
  readonly off: string
}

/** The codes named before "and n more". */
const OFF_NAMED = 3

export function decisionOf (facts: readonly StandardFact[]): Decision {
  const on = facts.filter((fact) => fact.on).length
  const off = facts.filter((fact) => !fact.on).map((fact) => fact.code)
  const offNote = off.length === 0
    ? 'Every standard is on, so every code can be asked for.'
    : `Off: ${off.slice(0, OFF_NAMED).join(', ')}${off.length > OFF_NAMED ? ` and ${String(off.length - OFF_NAMED)} more` : ''}. Everything else can be asked for.`
  return { on, total: facts.length, words: `${String(on)} of ${String(facts.length)} on`, percent: percentOf(on, facts.length), off: offNote }
}

/**
 * The code the PATH strip reads: the first one the table shows while it is narrowed by a word or a group, else the first code that is off,
 * else the first code. Undefined when the list holds none.
 */
export function pathTarget (facts: readonly StandardFact[], shown: readonly StandardFact[], query: StandardsQuery): StandardFact | undefined {
  if (isFiltered(query) && shown[0] !== undefined) return shown[0]
  return facts.find((fact) => !fact.on) ?? facts[0]
}
