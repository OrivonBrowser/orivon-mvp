// The rows the person orders in Integrations, under Loading: what each source of a name's content does (on, ask, off) and
// where it stands among the sources of every record type. The registry owns them: the rows of the data-gathering type
// are the load order, and these are the built-ins a profile starts with, the table read off the registry, and the edits
// that put the table in a given order.
import { moveInList, setState } from '../../../integrations/registry-edit.js'
import { claimedRows, offeringSite } from '../../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../../integrations/claimed-schemes.js'
import { loadFactsOf } from '../../../integrations/load-rows.js'
import type { CarriedRow } from '../registry-assembly.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { serverUnread } from '../unread-server.js'
import { BUILTIN_ROWS, DEFAULT_LOAD_ORDER, encodeLoadOrder, loadEntryId, loadTableOf, rowNameOf } from '../../../protocols/resolution/load-order.js'
import type { InstalledRow, InstalledRows, LoadRow, TableSource } from '../../../protocols/resolution/load-order.js'
import { recordTypeName } from '../../../protocols/resolution/record-type-words.js'
import { RECORD_TYPES } from '../../../protocols/resolution/records.js'
import type { RecordType } from '../../../protocols/resolution/records.js'
import { RECORD_TYPES as RECORD_TYPE_DEFINITIONS } from '../../../standards/record-types/index.js'
import { PAGE_SOURCE_RECORD_TYPES } from '../../../protocols/verifier-host/protocol.js'
import type { EndpointSource, GatherSource, PageSourceRecordType } from '../../../protocols/verifier-host/protocol.js'
import { effectiveHosting } from '../../../loader/manifest/integrations.js'
import type { GatherSourceFacts } from '../../verifier/gather-answerer.js'
import { rowReachesNode } from '../declared-sockets.js'
import { ORIVON_MARK } from './marks.js'

export { loadEntryId }

/** The built-in rows, each starting in the place and the mode the recommended order gives it. */
export const loadingSource = (): readonly NewBuiltIn[] =>
  BUILTIN_ROWS.map((row, position) => ({
    builtIn: true,
    id: loadEntryId(row.id),
    type: 'data-gathering',
    key: row.type,
    name: rowNameOf(row.id),
    icon: ORIVON_MARK,
    state: DEFAULT_LOAD_ORDER.find((each) => each.id === row.id)?.mode ?? 'on',
    ...(row.place === undefined ? {} : { place: row.place }),
    position,
    installedAt: 0
  }))

/** The id of the stand-in that holds the place of the record type `recordType` in the load order. */
export const gapEntryId = (recordType: string): string => `builtin:no-source-${recordType}`

/** The record types a server is trusted for: a row of one stands after every source whose bytes are checked. */
const SERVER_TRUSTED: readonly string[] = ['https', 'http']

/** Whether a load can take a record type from a source: a built-in row gathers it, or a page an integration brings can. A type that is none of these has no place in the load order. */
export const loadsFromSource = (recordType: string): boolean =>
  BUILTIN_ROWS.some((row) => row.type === recordType) || (PAGE_SOURCE_RECORD_TYPES as readonly string[]).includes(recordType)

/**
 * A stand-in row for each record type no built-in source gathers but one an integration brings could (Arweave, Torrent), in the order the build lists the types.
 * On a new profile each stands right before the first row a server is trusted for, so a source of its type that is checked
 * is tried before HTTPS and HTTP; a profile that kept an order before it gains them after its rows (`withBuiltIns`).
 * It is moved like a source; the row is not one, so the order the walk follows never has it. A source of its type
 * installed later lands right after it, which takes its place.
 */
export const loadingGapsSource = (): readonly NewBuiltIn[] => {
  const gathered = new Set<string>(BUILTIN_ROWS.map((row) => row.type))
  const firstServer = BUILTIN_ROWS.findIndex((row) => SERVER_TRUSTED.includes(row.type))
  return RECORD_TYPE_DEFINITIONS
    .filter((definition) => !gathered.has(definition.recordType) && loadsFromSource(definition.recordType))
    .map((definition, index) => ({
      builtIn: true,
      id: gapEntryId(definition.recordType),
      type: 'data-gathering',
      key: definition.recordType,
      name: recordTypeName(definition.recordType),
      icon: ORIVON_MARK,
      state: 'off',
      placeholder: true,
      position: firstServer + index,
      installedAt: 0
    }))
}

/** The person's load order as the registry holds it: every source in its place, with its mode. */
export const loadOrderOf = (entries: readonly IntegrationEntry[]): LoadRow[] => loadTableOf(entries).map((each) => each.row)

/** A row of the load order as a surface that summarises it is told: its name, and whether it reaches a node on this computer (`rowReachesNode`). */
export interface LoadOrderFact extends LoadRow {
  readonly name: string
  readonly reachesNode?: true
}

/** The load order with the names its sources go by, for a surface that summarises it; `revocationOf` leaves out the rows of a source Orivon has turned off, as the host does. */
export function loadOrderFacts (entries: readonly IntegrationEntry[], revocationOf: RevocationOf = () => undefined): LoadOrderFact[] {
  const reaching = new Set(claimedRows(entries, revocationOf).filter(rowReachesNode).map((found) => found.row))
  return loadTableOf(entries).map(({ row, source }) => ({ ...row, name: source.name, ...(reaching.has(row.id) ? { reachesNode: true as const } : {}) }))
}

/** What an installed row is called and loads, for every row an installed integration brought whose record type this Orivon defines. */
export function installedRowsOf (entries: readonly IntegrationEntry[], preinstalled: (origin: string) => boolean = () => false): InstalledRows {
  const rows: Record<string, InstalledRow> = {}
  for (const { row, source } of loadTableOf(entries)) {
    const declaration = source.declaration
    const pageOnly = declaration?.type === 'data-gathering' && declaration.endpoint === undefined && effectiveHosting(declaration) === 'page'
    if (pageOnly && gatherRecordOf(source.key) === undefined) continue
    if (source.builtIn || !(RECORD_TYPES as readonly string[]).includes(source.key)) continue
    // A server named for a record type whose reader reads this computer alone is read by no reader of this build (install refuses it): one already installed lists no row, and says why in its health.
    if (serverUnread(declaration, entries)) continue
    const facts = loadFactsOf(source)
    const reader = declaration?.type === 'protocol' ? declaration.name : undefined
    const site = offeringSite(source)
    rows[row.id] = { type: source.key as RecordType, name: source.name, ...(site === undefined ? {} : { site }), ...(source.origin !== undefined && preinstalled(source.origin) ? { preinstalled: true as const } : {}), ...(facts?.worded === true ? { source: facts.source, note: facts.note, ...(facts.offer === undefined ? {} : { offer: facts.offer }), ...(facts.yes === undefined ? {} : { yes: facts.yes }) } : {}), ...(reader === undefined ? {} : { integration: reader }) }
  }
  return rows
}

/** The entries Orivon has not turned off: a revoked source takes no part in loading, so no host is built for it and no stored choice of it holds. */
export function unrevoked<T> (entries: readonly T[], revocationOf: (entry: T) => string | undefined): T[] {
  return entries.filter((entry) => revocationOf(entry) === undefined)
}

/** Whether `row` is a row of the load order of `entries`, revoked sources left out. */
export function isLoadableRow<T extends TableSource> (entries: readonly T[], revocationOf: (entry: T) => string | undefined, row: string): boolean {
  return loadTableOf(unrevoked(entries, revocationOf)).some((each) => each.row.id === row)
}

/**
 * The installed rows that load by asking a server: a declaration with an `endpoint` that gathers IPFS content. The host builds one
 * verifying gatherer for each. A row in any mode is listed, so one set Off or Ask is already in place when the person turns it On.
 */
export function endpointSourcesOf (entries: readonly IntegrationEntry[]): EndpointSource[] {
  return loadTableOf(entries).flatMap(({ row, source }) => {
    const declaration = source.declaration
    if (source.builtIn || declaration?.type !== 'data-gathering' || declaration.endpoint === undefined) return []
    return source.key === 'ipfs' ? [{ row: row.id, record: source.key, endpoint: declaration.endpoint, name: source.name }] : []
  })
}

const gatherRecordOf = (key: string): PageSourceRecordType | undefined => PAGE_SOURCE_RECORD_TYPES.find((record) => record === key)

/**
 * The installed rows that load by asking a page: a declaration that runs as a page and gathers a record type the host can ask a source for. The host builds
 * one gatherer for each, in any mode, so a row set Off or Ask is already in place when the person turns it On.
 */
export function gatherSourcesOf (entries: readonly IntegrationEntry[]): GatherSource[] {
  return loadTableOf(entries).flatMap(({ row, source }) => {
    const declaration = source.declaration
    const record = gatherRecordOf(source.key)
    if (source.builtIn || declaration?.type !== 'data-gathering' || declaration.endpoint !== undefined || effectiveHosting(declaration) !== 'page' || record === undefined) return []
    return [{ row: row.id, record, name: source.name }]
  })
}

/**
 * The source behind `row`, for the host's call to it: an installed page-hosted source Orivon has not turned off and the person has not set Off. An Ask row is
 * included, since a load the person said yes to for this one time still goes through it.
 */
export function gatherSourceFacts (entries: readonly IntegrationEntry[], row: string): GatherSourceFacts | undefined {
  const found = loadTableOf(entries).find((each) => each.row.id === row)
  if (found === undefined || found.source.state === 'off' || found.source.principal === undefined) return undefined
  const listed = gatherSourcesOf(entries).find((each) => each.row === row)
  return listed === undefined ? undefined : { provider: found.source.principal, record: listed.record, state: found.source.state === 'on' ? 'on' : 'ask' }
}

/**
 * Puts each row of `rows` in its mode and the rows in the order `rows` gives them. The rows listed take the places that
 * listed rows hold, so a source `rows` does not name (one an installed integration brought) keeps its place, and a row this
 * registry does not hold (a private window leaves out what it was not allowed) is skipped. A mode a built-in row does not allow refuses the whole edit.
 */
export function applyLoadOrder (rows: readonly LoadRow[]): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    // A built-in source takes only the modes its row allows: the owner's own record is on or off, never asked about.
    if (rows.some((row) => BUILTIN_ROWS.some((each) => each.id === row.id && !each.modes.includes(row.mode)))) return { ok: false, reason: 'wrong-state' }
    let current = entries
    const held = (): Map<string, IntegrationEntry> => new Map(loadTableOf(current).map((each) => [each.row.id, each.source]))
    for (const row of rows) {
      const source = held().get(row.id)
      if (source === undefined || source.state === row.mode) continue
      const switched = setState(current, source, row.mode)
      if (!switched.ok) return switched
      current = switched.entries
    }
    const sources = held()
    const wanted = rows.flatMap((row) => sources.get(row.id) ?? [])
    const list = entriesOfType(current, 'data-gathering')
    const slots = list.flatMap((entry, index) => wanted.includes(entry) ? [index] : [])
    const target = list.map((entry, index) => slots.includes(index) ? wanted[slots.indexOf(index)] ?? entry : entry)
    for (const [index, entry] of target.entries()) {
      const placed = moveInList(current, entry, index)
      if (!placed.ok) return placed
      current = placed.entries
    }
    return { ok: true, entries: current }
  }
}

/**
 * The rows that took over from an earlier build's node row and gateways row (`taken`, which may hold the rows other packages took over too), set as the one-choice source of
 * the node card the caller serves means them: `node` asks the gateways before using them, `gateways` skips the node. `record` is the record type of that card; only the rows of
 * `taken` of that record type count, a row that reads only the network being a gateways row and any other a node row. Every other row, a taken row of another record type among
 * them, and the order are left as they are.
 */
export const useNodeCardSource = (record: string, source: 'node' | 'gateways', taken: readonly CarriedRow[]) => (entries: readonly IntegrationEntry[]): RegistryEdit => {
  const ids = new Set(taken.map((carry) => carry.to))
  const networkOnly = new Map(entries.filter((entry) => ids.has(entry.id) && entry.key === record).map((entry) => [entry.id, loadFactsOf(entry)?.networkOnly === true]))
  const mode = (gateways: boolean): LoadRow['mode'] => source === 'node' ? (gateways ? 'ask' : 'on') : (gateways ? 'on' : 'off')
  return applyLoadOrder(loadOrderOf(entries).map((row) => networkOnly.has(row.id) ? { id: row.id, mode: mode(networkOnly.get(row.id) === true) } : row))(entries)
}

/** `rows` as the Networks view reads them: the row of a packet that took over from an earlier row stands under the id the earlier row had. */
export const asEarlierRows = (rows: readonly LoadRow[], taken: readonly CarriedRow[]): LoadRow[] =>
  rows.map((row) => { const carry = taken.find((each) => each.to === row.id); return carry === undefined ? row : { id: carry.from, mode: row.mode } })

/** The mode of the row that took over from the earlier row `from`: undefined while no row did, or it is not in the registry. */
export const modeOfEarlier = (entries: readonly IntegrationEntry[], taken: readonly CarriedRow[], from: string): LoadRow['mode'] | undefined =>
  asEarlierRows(loadOrderOf(entries), taken).find((row) => row.id === from)?.mode

/** The row that took over from the earlier row `from`, given `mode`; every other row and the order stay as they are. Refused (`unknown-entry`) while no row did. */
export const useModeOfEarlier = (from: string, mode: LoadRow['mode'], taken: readonly CarriedRow[]) => (entries: readonly IntegrationEntry[]): RegistryEdit => {
  const to = taken.find((carry) => carry.from === from)?.to
  const rows = loadOrderOf(entries)
  if (to === undefined || !rows.some((row) => row.id === to)) return { ok: false, reason: 'unknown-entry' }
  return applyLoadOrder(rows.map((row) => row.id === to ? { id: row.id, mode } : row))(entries)
}

/**
 * Calls `listener` when the load order changes, a mode or a place, or a source that loads by asking a server is added, removed or points elsewhere, or the handle of a row an
 * integration declared changes (`handlesOf`: it names the code and reach of the integration that reads the row, so a bundle-only update, a revoke or a change of what the
 * integration was granted is one), and for no other change of the registry. A change of `grants` is listened to for that. Returns the removal.
 */
export function watchLoadOrder (service: { readonly entries: () => readonly IntegrationEntry[], readonly revocationOf?: RevocationOf, readonly onChange: (listener: () => void) => () => void, readonly grants?: { readonly onChange: (listener: () => void) => () => void } }, listener: () => void, handlesOf: () => readonly string[] = () => []): () => void {
  const rows = (): string => JSON.stringify(claimedRows(service.entries(), service.revocationOf ?? (() => undefined)).map((found) => [found.row, found.scheme, found.reader.id, found.reader.declarationHash]))
  const read = (): string => `${encodeLoadOrder(loadOrderOf(service.entries()))}\n${JSON.stringify(endpointSourcesOf(service.entries()))}\n${JSON.stringify(gatherSourcesOf(service.entries()))}\n${rows()}\n${JSON.stringify(handlesOf())}`
  let seen = read()
  const check = (): void => {
    const next = read()
    if (next === seen) return
    seen = next
    listener()
  }
  const stops = [service.onChange(check), ...(service.grants === undefined ? [] : [service.grants.onChange(check)])]
  return () => { for (const stop of stops) stop() }
}
