// The "Load sites from" rows an installed declaration brings, and where each lands among the rows the person has ordered. Pure.
//
// A `protocol` declaration brings the rows its `loadRows` list, each a row of the one list of data gathering under an id of its own,
// `<origin>#<declarationId>@<record>[.<row id>]`, since the declaration's own id is the protocol's. A `data-gathering` declaration's rows
// are the ones it always had, one per record type under its own id; its `loadRows` word them, and a row with an `id` is one more. A
// declaration's rows are read by that declaration and by no other: nothing here names a record type, a scheme or an integration.

import type { Integration, LoadRowDeclaration } from '../contracts/index.js'
import type { IntegrationEntry } from './registry-model.js'

export type LoadPlace = 'early' | 'late'
export type LoadRowMode = 'on' | 'ask' | 'off'

/** What a declaration says of one of its rows, with every default filled in. */
export interface LoadRowFacts {
  /** The record type the row loads. */
  readonly record: string
  /** The row's id within its declaration, when it has one. */
  readonly rowId?: string
  /** This declaration's own row, as `CallRow.own` says: its `id`, or its record type when it declared none. */
  readonly own: string
  readonly place: LoadPlace
  readonly mode: LoadRowMode
  readonly source: string
  readonly note: string
  readonly offer?: string
  readonly yes?: string
  /** Whether the declaration worded the row (listed it in `loadRows`), as against a row that takes every default. */
  readonly worded: boolean
  /** Set when the row says its reads go only to servers over the network (`LoadRowDeclaration.networkOnly`), never to a program on this computer. */
  readonly networkOnly?: true
}

const rowsOf = (declaration: Integration): readonly LoadRowDeclaration[] =>
  declaration.type === 'protocol' || declaration.type === 'data-gathering' ? declaration.loadRows ?? [] : []

/** The facts of `row`, a row of `declaration`; or of the row a data-gathering declaration has for `record` when it worded none (`row` undefined). */
function factsOf (declaration: Integration, record: string, row: LoadRowDeclaration | undefined): LoadRowFacts {
  return {
    record,
    ...(row?.id === undefined ? {} : { rowId: row.id }),
    own: row?.id ?? record,
    place: row?.place ?? (declaration.type === 'protocol' ? 'early' : 'late'),
    mode: row?.mode ?? 'on',
    source: row?.source ?? declaration.name,
    note: row?.note ?? declaration.name,
    ...(row?.offer === undefined ? {} : { offer: row.offer }),
    ...(row?.yes === undefined ? {} : { yes: row.yes }),
    worded: row !== undefined,
    ...(row?.networkOnly === true ? { networkOnly: true as const } : {})
  }
}

/** The id of a row a declaration brings under an id of its own. */
export const loadRowEntryId = (origin: string, declarationId: string, record: string, rowId?: string): string =>
  `${origin}#${declarationId}@${record}${rowId === undefined ? '' : `.${rowId}`}`

/** The id of the declaration an entry belongs to: `<origin>#<declarationId>`, which a row it brings under an id of its own shares with its plain rows. */
export const declarationIdOf = (entry: Pick<IntegrationEntry, 'id' | 'builtIn' | 'origin' | 'declaration'>): string =>
  entry.builtIn || entry.origin === undefined || entry.declaration === undefined ? entry.id : `${entry.origin}#${entry.declaration.id}`

/**
 * The rows `declaration` brings under an id of its own: every row a protocol lists, and the rows a data-gathering declaration lists
 * with an `id`. The rest of a data-gathering declaration's rows are its plain ones (`plainFacts`).
 */
export function declaredRowsOf (declaration: Integration): readonly LoadRowFacts[] {
  return rowsOf(declaration).filter((row) => declaration.type === 'protocol' || row.id !== undefined).map((row) => factsOf(declaration, row.record, row))
}

/** The facts of the plain row a data-gathering declaration has for `record`, which is its row under its own id. */
export function plainFacts (declaration: Integration, record: string): LoadRowFacts {
  return factsOf(declaration, record, rowsOf(declaration).find((row) => row.record === record && row.id === undefined))
}

const SUFFIX = /^@([a-z][a-z0-9-]*)(?:\.([a-z0-9][a-z0-9-]*))?$/

/** The row an entry id's part after `<origin>#<declarationId>` names, when it names one `declaration` brings. */
export function declaredRowAt (declaration: Integration, suffix: string, key: string): LoadRowFacts | undefined {
  const found = SUFFIX.exec(suffix)
  if (found === null || found[1] !== key) return undefined
  return declaredRowsOf(declaration).find((facts) => facts.record === found[1] && facts.rowId === found[2])
}

/** What an installed entry's declaration says of the row it is, when it is a row of the load order (`data-gathering`). */
export function loadFactsOf (entry: Pick<IntegrationEntry, 'id' | 'key' | 'type' | 'builtIn' | 'origin' | 'declaration'>): LoadRowFacts | undefined {
  const { declaration, origin } = entry
  if (entry.builtIn || entry.type !== 'data-gathering' || declaration === undefined || origin === undefined) return undefined
  const base = `${origin}#${declaration.id}`
  if (entry.id === base) return declaration.type === 'data-gathering' ? plainFacts(declaration, entry.key) : undefined
  return entry.id.startsWith(`${base}@`) ? declaredRowAt(declaration, entry.id.slice(base.length), entry.key) : undefined
}

/** The part of the order an entry holds: a built-in row's own, or the one its declaration gives a row it brings. */
export const placeOf = (entry: Pick<IntegrationEntry, 'id' | 'key' | 'type' | 'builtIn' | 'origin' | 'declaration' | 'place'>): LoadPlace | undefined =>
  entry.builtIn ? entry.place : loadFactsOf(entry)?.place

/** Where the row an entry is stands among the rows its declaration lists: the order a fresh profile adds them in. A row the declaration does not list (a plain row of a data-gathering one) comes after those it does. */
export function declaredPosition (entry: Pick<IntegrationEntry, 'id' | 'key' | 'type' | 'builtIn' | 'origin' | 'declaration'>): number {
  const { declaration } = entry
  const facts = loadFactsOf(entry)
  if (declaration === undefined || facts === undefined) return Number.MAX_SAFE_INTEGER
  const listed = rowsOf(declaration)
  const at = listed.findIndex((row) => row.record === facts.record && row.id === facts.rowId)
  return at < 0 ? listed.length : at
}

/** The record types a web server loads: a row of one is the site's own server, which every other source is tried before. */
const SERVER_KEYS: readonly string[] = ['https', 'http']

const lastIndex = (list: readonly IntegrationEntry[], test: (entry: IntegrationEntry) => boolean): number => {
  for (let index = list.length - 1; index >= 0; index--) if (test(list[index] as IntegrationEntry)) return index
  return -1
}

/**
 * Where a new row of record type `key` and part `place` lands in `list`, the whole order of data gathering as the person has it. It goes right after the last
 * row of its record type in its part (a stand-in for the type counts as one, wherever the person put it); else after the last row of its part, and never before
 * an `early` row when it is `late`; else an `early` row right after the owner's own record, and a `late` row right before the first stand-in or web server row.
 * It never passes a row of its own record type. So a row a declaration adds is never ahead of a source the person ordered for its type, and where the person
 * placed the type's stand-in or an earlier source of it, that place is the one it takes.
 */
export function landingIndex (list: readonly IntegrationEntry[], key: string, place: LoadPlace): number {
  const same = lastIndex(list, (row) => row.key === key && (row.placeholder === true || placeOf(row) === place))
  const ofType = lastIndex(list, (row) => row.key === key)
  if (same >= 0) return ofType + 1
  const ofPart = lastIndex(list, (row) => placeOf(row) === place)
  let at: number
  if (ofPart >= 0) at = ofPart + 1
  else if (place === 'early') at = list.findIndex((row) => row.builtIn && row.key === 'contenthash') + 1
  else {
    const first = list.findIndex((row) => row.placeholder === true || SERVER_KEYS.includes(row.key))
    at = first < 0 ? list.length : first
  }
  at = Math.max(at, ofType + 1)
  return place === 'late' ? Math.max(at, lastIndex(list, (row) => placeOf(row) === 'early') + 1) : at
}
