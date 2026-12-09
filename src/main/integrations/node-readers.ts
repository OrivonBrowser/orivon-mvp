// The network nodes that run on this computer and the rows of "Load sites from" that read through them, read from the registry alone: a row reads through a node when its reader
// asks for a code the node answers, or is the node's own site's reader and reaches a program on this computer (`rowReachesNode`); a row that reads the network alone
// (`networkOnly`) or a server another integration brought never does. The Available networks popup draws a card for each such node and its switch moves those rows;
// the Health view says a node stands Off for them (`held-node.ts`). Nothing here names a package, a scheme or a node. Durable: plain data, tied to nothing of Electron.
import { satisfiesCode } from '../../broker/policy/standard-code.js'
import { claimedRows } from '../../integrations/claimed-schemes.js'
import type { ClaimedRow, RevocationOf } from '../../integrations/claimed-schemes.js'
import { entryProvides, entryUses } from '../../integrations/dependency-graph.js'
import { setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { applyLoadOrder, loadOrderOf } from './builtins/loading.js'
import { rowReachesNode } from './declared-sockets.js'

/** Whether `entry` is a row of an installed network node that says it runs on this computer. */
export const isLocalNode = (entry: IntegrationEntry): boolean =>
  entry.type === 'network-node' && entry.declaration?.type === 'network-node' && entry.declaration.local === true

/** The local nodes of `entries`, one entry for each declaration however many codes it answers, in the registry's order. */
export function localNodes (entries: readonly IntegrationEntry[]): IntegrationEntry[] {
  const seen = new Set<string>()
  return entries.filter((entry) => {
    if (!isLocalNode(entry) || seen.has(entry.id)) return false
    seen.add(entry.id)
    return true
  })
}

/** Whether the reader of `found` asks for a code `node` answers. */
function asksNode (found: ClaimedRow, node: IntegrationEntry): boolean {
  const provided = entryProvides(node)
  return entryUses(found.reader).some((use) => provided.some((code) => satisfiesCode(code, use.code)))
}

/** Whether the row `found` reads through the node `node`: its reader uses a code the node answers, or is of the node's own site and reaches a node on this computer. */
function readsThrough (found: ClaimedRow, node: IntegrationEntry): boolean {
  if (found.networkOnly === true || found.endpoint !== undefined) return false
  if (asksNode(found, node)) return true
  return node.origin !== undefined && found.reader.origin === node.origin && rowReachesNode(found)
}

/** The ids of the rows of the load order that read through `node`, among the rows read now (their reader is on and not revoked). */
export function rowsReadingThrough (entries: readonly IntegrationEntry[], revocationOf: RevocationOf, node: IntegrationEntry): readonly string[] {
  return claimedRows(entries, revocationOf).filter((found) => readsThrough(found, node)).map((found) => found.row)
}

/** Whether the node's switch stands On: a row that reads through it is not Off, or, with no such row, the node's own row is not Off. */
export function nodeSwitchIsOn (entries: readonly IntegrationEntry[], revocationOf: RevocationOf, node: IntegrationEntry): boolean {
  const reading = new Set(rowsReadingThrough(entries, revocationOf, node))
  if (reading.size > 0) return entries.some((entry) => reading.has(entry.id) && entry.state !== 'off')
  return entries.some((entry) => entry.id === node.id && entry.state !== 'off' && entry.state !== 'idle')
}

/**
 * The switch of the node whose declaration is `id`: the rows that read through it are set On or Off and every other row and the order stay as they are; a node no row reads
 * through has its own rows set. Switched On, a node's own rows the person turned Off come back On too (never a row the revocation list names, which stays Off), so a card whose
 * node was turned off in Integrations can be switched on again. Refused (`unknown-entry`) for an id that is no local node.
 */
export const useNode = (id: string, on: boolean, revocationOf: RevocationOf) => (entries: readonly IntegrationEntry[]): RegistryEdit => {
  const own = entries.filter((entry) => entry.id === id && isLocalNode(entry))
  const node = own[0]
  if (node === undefined) return { ok: false, reason: 'unknown-entry' }
  const reading = new Set(rowsReadingThrough(entries, revocationOf, node))
  let current = entries
  if (reading.size > 0) {
    const edit = applyLoadOrder(loadOrderOf(entries).map((row) => reading.has(row.id) ? { id: row.id, mode: on ? 'on' : 'off' } : row))(entries)
    if (!edit.ok) return edit
    current = edit.entries
  }
  // With rows that read through the node the Off is theirs alone, and an own row that is Ask or On stays as it is.
  for (const entry of own) {
    if (reading.size > 0 && (!on || entry.state !== 'off')) continue
    if (on && revocationOf(entry) !== undefined) continue
    const edit = setState(current, entry, on ? 'on' : 'off')
    if (!edit.ok) return edit
    current = edit.entries
  }
  return { ok: true, entries: current }
}
