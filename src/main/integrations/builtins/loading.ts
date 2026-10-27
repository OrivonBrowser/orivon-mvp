// The rows the person orders under Settings, Web3, 'Load sites from': what each source of a name's content does (on,
// ask, off) and where it stands among the rows of its record type. The setting `web3.loadOrder` is the writer, and the
// registry mirrors it.
import { move, setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { BUILTIN_ROWS, rowNameOf } from '../../../protocols/resolution/load-order.js'
import type { LoadRow } from '../../../protocols/resolution/load-order.js'

export const loadEntryId = (rowId: string): string => `builtin:load-${rowId}`

export const loadingSource = (): readonly NewBuiltIn[] =>
  BUILTIN_ROWS.map((row) => ({ builtIn: true, id: loadEntryId(row.id), type: 'data-gathering', key: row.type, name: rowNameOf(row.id), installedAt: 0 }))

const recordTypeOf = (rowId: string): string | undefined => BUILTIN_ROWS.find((builtin) => builtin.id === rowId)?.type

/** Puts each row in the mode and place the order gives it among the rows of its record type. A row this registry does not hold (a private window leaves out what it was not allowed) is skipped. */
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
      const placed = move(switched.entries, ref, rows.filter((other) => recordTypeOf(other.id) === key).indexOf(row))
      if (!placed.ok) return placed
      current = placed.entries
    }
    return { ok: true, entries: current }
  }
}
