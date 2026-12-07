// A node of this computer that stands Off because the person's order does: the row of "Load sites from" that reads through it is Off. A package that brings the node and the
// row keeps the node's rows in step with the row, so no node listens for a person who chose to read without one; the Health view then has to say why a node a site or a reader
// depends on is not running, and the person reads where to switch it on again. Read from the registry alone: a row of a protocol that reaches a node on this computer
// (`rowReachesNode`), of the same site as the node, that is Off. Nothing here names a package, a scheme or a node.
import { claimedRows } from '../../integrations/claimed-schemes.js'
import type { RevocationOf } from '../../integrations/claimed-schemes.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import { rowReachesNode } from './declared-sockets.js'

/** What the Health card of such a node says it needs: the place to turn the row on. */
export const HELD_OFF_WORDS = `Turned off in ${LOAD_ORDER_PLACE.words}`

/** The words for `entry` when it is a node that is Off while a row of the same site that reads through a node on this computer is Off, else undefined. */
export function heldOffWords (entry: IntegrationEntry, entries: readonly IntegrationEntry[], revocationOf: RevocationOf): string | undefined {
  if (entry.type !== 'network-node' || entry.state !== 'off' || entry.origin === undefined) return undefined
  const rowOff = claimedRows(entries, revocationOf).some((claimed) => rowReachesNode(claimed) && claimed.reader.origin === entry.origin && entries.some((row) => row.id === claimed.row && row.state === 'off'))
  return rowOff ? HELD_OFF_WORDS : undefined
}
