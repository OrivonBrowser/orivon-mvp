// The load order the reads of a principal's code walk. A read for code has no yes of the person's, so it never reaches a server of someone else's choosing it was not
// meant for. Per record type whose records a reader checks block by block (`readerChecks`): the first row the person has On that reads a program on this computer (the person's
// node) is the one that is read, and every other row of that type an installed integration brought is Off, a gateway or a second row that also declares a loopback address among
// them, whatever the node does and wherever the person placed those rows; with no such row On, a row that reads servers over the network is still Off for a type that is read from
// a node alone (`readsFromNodeOnly`), and the person's for any other. Which rows read a program here is each row's own word (`InstalledRow.reachesNode`, from main), never an id,
// a scheme or a package: a row that declares a loopback address among other reach is such a row, so it is kept only as the person's first choice among them. Otherwise the order is
// the person's.

import { readerChecks, readsFromNodeOnly } from '../../standards/record-reading.js'
import type { InstalledRows, LoadRow } from '../resolution/load-order.js'

/** How a record type's rows are ordered for code: not at all (`none`), one node row and no other (`node`), or one node row and, without it, no row that reads servers (`node-only`). */
export type NodeRule = 'none' | 'node' | 'node-only'

/** The rule of `type`, from its data. */
export const nodeRuleOf = (type: string): NodeRule => !readerChecks(type) ? 'none' : readsFromNodeOnly(type) ? 'node-only' : 'node'

export function codeOrderOf (order: readonly LoadRow[], installed: InstalledRows = {}, ruleOf: (type: string) => NodeRule = nodeRuleOf): readonly LoadRow[] {
  const known = (id: string): InstalledRows[string] | undefined => Object.hasOwn(installed, id) ? installed[id] : undefined
  const nodeTypeOf = (id: string): string | undefined => {
    const type = known(id)?.type
    return type !== undefined && ruleOf(type) !== 'none' ? type : undefined
  }
  // The row each type reads its node through: the first one the person has On that says it reads a program here.
  const chosen = new Map<string, string>()
  for (const row of order) {
    const type = nodeTypeOf(row.id)
    if (type !== undefined && row.mode === 'on' && known(row.id)?.reachesNode === true && !chosen.has(type)) chosen.set(type, row.id)
  }
  const off = (id: string): boolean => {
    const type = nodeTypeOf(id)
    if (type === undefined || chosen.get(type) === id) return false
    if (chosen.has(type)) return true
    return ruleOf(type) === 'node-only' && known(id)?.reachesNode !== true
  }
  if (!order.some((row) => off(row.id))) return order
  return order.map((row) => off(row.id) ? { id: row.id, mode: 'off' as const } : row)
}
