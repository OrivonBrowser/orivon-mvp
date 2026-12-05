// The load order the reads of a principal's code walk. A read for code has no yes of the person's, so it never reaches a server of someone else's choosing it was not
// meant for: while a row that reads IPFS through a program on this computer (the person's node) is On, every other IPFS row an installed integration brought, a gateway
// among them, is Off, whatever the node does and wherever the person placed those rows; a Swarm row that reads servers over the network is always Off, since Swarm is read
// from the node Orivon runs. Which rows read a program here is each row's own word (`InstalledRow.reachesNode`, from main), never an id, a scheme or a package. Otherwise the
// order is the person's.

import type { InstalledRows, LoadRow } from '../resolution/load-order.js'

export function codeOrderOf (order: readonly LoadRow[], installed: InstalledRows = {}): readonly LoadRow[] {
  const known = (id: string): InstalledRows[string] | undefined => Object.hasOwn(installed, id) ? installed[id] : undefined
  const nodeIsSource = order.some((row) => {
    const own = known(row.id)
    return row.mode === 'on' && own?.type === 'ipfs' && own.reachesNode === true
  })
  const remote = (id: string): boolean => {
    const own = known(id)
    if (own === undefined || own.reachesNode === true) return false
    return own.type === 'bzz' || (own.type === 'ipfs' && nodeIsSource)
  }
  if (!order.some((row) => remote(row.id))) return order
  return order.map((row) => remote(row.id) ? { id: row.id, mode: 'off' as const } : row)
}
