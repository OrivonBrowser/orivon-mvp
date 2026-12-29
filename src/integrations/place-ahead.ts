// Where a row a later build adds to a site the profile already holds lands among that site's other rows. Pure over the entries.
import { move } from './registry-edit.js'
import type { RegistryEdit } from './registry-edit.js'
import { ONE_LIST_TYPES, entriesOf } from './registry-model.js'
import type { IntegrationEntry } from './registry-model.js'

/**
 * Places the rows of the declaration `declarationId` of `origin` directly ahead of the row of `otherId`, a declaration of the same site, under each key the two share. A row that already stands
 * ahead of it stays where it is, and every other row keeps its order. A named row that is off is passed by none: the person uses what stands after it, and a row placed ahead of it would take
 * that place. A one-list type, whose rows are ordered across keys, is left as it is.
 */
export function placeAhead (entries: readonly IntegrationEntry[], origin: string, declarationId: string, otherId: string): RegistryEdit {
  const rowsOf = (id: string): IntegrationEntry[] => entries.filter((row) => !row.builtIn && row.origin === origin && row.declaration?.id === id && !ONE_LIST_TYPES.has(row.type))
  const others = rowsOf(otherId).filter((row) => row.state !== 'off')
  return rowsOf(declarationId).reduce<RegistryEdit>((edit, row) => {
    if (!edit.ok) return edit
    const members = entriesOf(edit.entries, row.type, row.key)
    const at = members.findIndex((member) => member.id === row.id)
    const to = members.findIndex((member) => others.some((other) => other.id === member.id))
    return to < 0 || at < to ? edit : move(edit.entries, { id: row.id, key: row.key }, to)
  }, { ok: true, entries })
}
