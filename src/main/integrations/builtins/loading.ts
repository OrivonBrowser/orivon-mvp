// The rows the person orders under Settings, Web3, 'Load sites from': what each source of a name's content does (on,
// ask, off) and where it stands among the rows of its record type. The setting `web3.loadOrder` is the writer, and the
// registry mirrors it.
import { move, setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { entriesOf, findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BUILTIN_ROWS, rowNameOf } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'

export const loadEntryId = (rowId: string): string => `builtin:load-${rowId}`

export const loadingSource = (): readonly NewBuiltIn[] =>
  BUILTIN_ROWS.map((row) => ({ builtIn: true, id: loadEntryId(row.id), type: 'data-gathering', key: row.type, name: rowNameOf(row.id), installedAt: 0 }))

const recordTypeOf = (rowId: string): string | undefined => BUILTIN_ROWS.find((builtin) => builtin.id === rowId)?.type

const isLoadingRow = (entry: IntegrationEntry): boolean => entry.builtIn && entry.id.startsWith('builtin:load-')

/** Puts each row in the mode the order gives it, and the built-in rows of a record type in its sequence. They keep the slots they hold, so an installed row the person placed among them stays where it is. A row this registry does not hold (a private window leaves out what it was not allowed) is skipped. */
export function followLoadOrder (rows: readonly LoadRow[]): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    let current = entries
    for (const row of rows) {
      const key = recordTypeOf(row.id)
      if (key === undefined) continue
      const ref = { id: loadEntryId(row.id), key }
      if (findEntry(current, ref) === undefined) continue
      const switched = setState(current, ref, row.mode)
      if (!switched.ok) return switched
      current = switched.entries
    }
    for (const key of new Set(rows.map((row) => recordTypeOf(row.id)))) {
      if (key === undefined) continue
      const group = entriesOf(current, 'data-gathering', key)
      const slots = group.flatMap((entry, index) => isLoadingRow(entry) ? [index] : [])
      const wanted = rows.flatMap((row) => recordTypeOf(row.id) === key ? group.filter((entry) => entry.id === loadEntryId(row.id)) : [])
      const sequence = [...wanted, ...group.filter((entry) => isLoadingRow(entry) && !wanted.includes(entry))]
      const target = group.map((entry, index) => slots.includes(index) ? sequence[slots.indexOf(index)] ?? entry : entry)
      for (const [index, entry] of target.entries()) {
        const placed = move(current, { id: entry.id, key }, index)
        if (!placed.ok) return placed
        current = placed.entries
      }
    }
    return { ok: true, entries: current }
  }
}
