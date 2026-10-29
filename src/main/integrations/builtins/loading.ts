// The rows the person orders in Integrations, under Loading: what each source of a name's content does (on, ask, off) and
// where it stands among the sources of every record type. The registry owns them: the rows of the data-gathering type
// are the load order, and these are the built-ins a profile starts with, the table read off the registry, and the edits
// that put the table in a given order.
import { moveInList, setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BUILTIN_ROWS, DEFAULT_LOAD_ORDER, encodeLoadOrder, loadEntryId, loadTableOf, rowNameOf, withIpfsSource } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import { recordTypeName } from '../../../protocols/resolution/record-type-words.js'
import { RECORD_TYPES } from '../../../standards/record-types/index.js'

export { loadEntryId }

/** The built-in rows, each starting in the place and the mode the recommended order gives it. */
export const loadingSource = (): readonly NewBuiltIn[] =>
  BUILTIN_ROWS.map((row, position) => ({
    builtIn: true,
    id: loadEntryId(row.id),
    type: 'data-gathering',
    key: row.type,
    name: rowNameOf(row.id),
    state: DEFAULT_LOAD_ORDER.find((each) => each.id === row.id)?.mode ?? 'on',
    position,
    installedAt: 0
  }))

/** The id of the stand-in that holds the place of the record type `recordType` in the load order. */
export const gapEntryId = (recordType: string): string => `builtin:no-source-${recordType}`

/**
 * A stand-in row for each record type no built-in source gathers (Arweave, Torrent), in the order the build lists the types.
 * It starts after every row, like any built-in a profile gains later, and is moved like a source; the row is not one, so
 * the order the walk follows never has it. A source of its type installed later lands right after it, which takes its place.
 */
export const loadingGapsSource = (): readonly NewBuiltIn[] => {
  const gathered = new Set<string>(BUILTIN_ROWS.map((row) => row.type))
  return RECORD_TYPES
    .filter((definition) => !gathered.has(definition.recordType))
    .map((definition) => ({
      builtIn: true,
      id: gapEntryId(definition.recordType),
      type: 'data-gathering',
      key: definition.recordType,
      name: recordTypeName(definition.recordType),
      state: 'off',
      placeholder: true,
      installedAt: 0
    }))
}

/** The person's load order as the registry holds it: every source in its place, with its mode. */
export const loadOrderOf = (entries: readonly IntegrationEntry[]): LoadRow[] => loadTableOf(entries).map((each) => each.row)

/** The load order with the names its sources go by, for a surface that summarises it. */
export const loadOrderFacts = (entries: readonly IntegrationEntry[]): Array<LoadRow & { readonly name: string }> =>
  loadTableOf(entries).map(({ row, source }) => ({ ...row, name: source.name }))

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

/** The IPFS rows set as the one-choice IPFS source means them (`withIpfsSource`), every other row and the order left as they are. */
export const useIpfsSource = (source: 'node' | 'gateways') => (entries: readonly IntegrationEntry[]): RegistryEdit =>
  applyLoadOrder(withIpfsSource(loadOrderOf(entries), source))(entries)

/** Calls `listener` when the load order changes, a mode or a place, and for no other change of the registry. Returns the removal. */
export function watchLoadOrder (service: { readonly entries: () => readonly IntegrationEntry[], readonly onChange: (listener: () => void) => () => void }, listener: () => void): () => void {
  let seen = encodeLoadOrder(loadOrderOf(service.entries()))
  return service.onChange(() => {
    const next = encodeLoadOrder(loadOrderOf(service.entries()))
    if (next === seen) return
    seen = next
    listener()
  })
}
