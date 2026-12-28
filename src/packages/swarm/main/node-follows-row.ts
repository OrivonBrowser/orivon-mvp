// The Swarm node runs only while the person's Swarm row is on and read: the row of "Load sites from" that reads Swarm through the node on this computer, while the package's reader holds
// bzz://. The node is an integration of its own, a page the browser starts with itself while any row of it lets a host run (a row that is not Off) and which holds its API port from then on,
// and any site or app granted its code can call it. So a person who switched Swarm off would otherwise have a node listening and answering the first call. This keeps the node's rows in
// step with the person's row: they are switched Off whenever the Swarm row is Off, is not read (its reader is off, idle beside another bzz:// or revoked) or is not in the registry (a packet
// that arrives late brings its rows in whatever order), which puts the page to sleep and leaves no row to answer a call of its code. A row it switched Off is written down
// (`held-node-rows.ts`) with the state it was in, and when the Swarm row is on and read again exactly those rows go back to that state: a node row the person switched Off themselves is
// never switched On by this, whatever the Swarm row does, and neither is one that came with no state to go back to.
// Tied to Electron through the registry service it reads.
import { claimedRows } from '../../../integrations/claimed-schemes.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { SWARM_NODE_ID, SWARM_READER_ID, SWARM_RECORD } from '../integration/declaration.js'
import type { HeldRow, HeldRows } from './held-node-rows.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange' | 'revocationOf'>

const sameRow = (held: Pick<HeldRow, 'id' | 'key'>, entry: Pick<IntegrationEntry, 'id' | 'key'>): boolean => held.id === entry.id && held.key === entry.key

/**
 * Keeps the rows of the node's integration, the one this package added from `origin`, as the person's Swarm row says, now and at every change of the registry. Returns how to stop.
 * A refusal (rows that cannot be kept) leaves the node's rows as they are and is logged once for each reason; every switch it makes is logged with its reason, for the report.
 */
export function followNodeRow (registry: NodeRowRegistry, origin: string, held: HeldRows, log: (message: string) => void = (message) => { console.warn(message) }): () => void {
  const personsRow = loadRowEntryId(origin, SWARM_READER_ID, SWARM_RECORD)
  const isNodeRow = (entry: IntegrationEntry): boolean => entry.type === 'network-node' && !entry.builtIn && entry.origin === origin && entry.declaration?.id === SWARM_NODE_ID
  /** The rows this follower switched Off and has not switched back: read once, then kept in step with `held`. */
  let marks: readonly HeldRow[] | undefined
  let settling = false
  let lastRefusal: string | undefined
  let lastUnkept: string | undefined

  const keep = (next: readonly HeldRow[]): void => {
    const was = marks ?? held.read()
    marks = next
    if (next.length === was.length && next.every((row, at) => was[at]?.id === row.id && was[at]?.key === row.key && was[at]?.was === row.was)) return
    try {
      held.write(next)
      lastUnkept = undefined
    } catch (error) {
      const reason = String(error)
      if (reason !== lastUnkept) {
        lastUnkept = reason
        log(`[swarm] the node's rows this switched off could not be written down, so they stay off after a restart (${reason})`)
      }
    }
  }

  const refuse = (state: EntryState, reason: string): void => {
    if (reason === lastRefusal) return
    lastRefusal = reason
    log(`[swarm] the Swarm node's rows could not be switched ${state} to follow the Swarm row (${reason})`)
  }

  const settle = (): void => {
    if (settling) return
    const entries = registry.entries()
    const row = entries.find((entry) => entry.id === personsRow)
    // The person's row is not Off and is read: its reader is the one in use for bzz://, on and not revoked. A reader switched Off alone, or left idle by another integration that holds
    // bzz://, leaves the row's own state as it was and reads nothing from the node.
    const on = row !== undefined && row.state !== 'off' && claimedRows(entries, registry.revocationOf).some((claimed) => claimed.row === row.id)
    const nodes = entries.filter(isNodeRow)
    // A mark of a row that is not Off now (the person switched it on) says nothing any more, and neither does one of a row that is gone while the package is still in the registry (removed, or dropped by
    // an update). While the registry holds no row of the package at all (a start that could not read it, or a packet that has not arrived) a mark is kept: dropping it would leave the rows Off for good.
    const packageHere = entries.some((entry) => entry.origin === origin)
    const standing = (marks ?? held.read()).filter((mark) => {
      const node = nodes.find((each) => sameRow(mark, each))
      return node === undefined ? !packageHere : node.state === 'off'
    })
    const markOf = (node: IntegrationEntry): HeldRow | undefined => standing.find((mark) => sameRow(mark, node))
    // A node row of the same code that is on is the person's own choice of a node, which this never makes idle: the mark of a row beside it is let go, the row stays Off.
    const runBySomeoneElse = (node: IntegrationEntry): boolean => entries.some((other) => other.type === 'network-node' && other.key === node.key && other.id !== node.id && other.state === 'on')
    // Every row that lets the host run is switched Off, an Ask row as well as an On one; only a row this switched Off goes back, to the state it was in.
    const toOff = on ? [] : nodes.filter((node) => node.state !== 'off')
    const toBack = on ? nodes.filter((node) => markOf(node) !== undefined && !runBySomeoneElse(node)) : []
    const letGo = on ? nodes.filter((node) => markOf(node) !== undefined && runBySomeoneElse(node)) : []
    const stays = standing.filter((mark) => ![...toBack, ...letGo].some((node) => sameRow(mark, node)))
    if (toOff.length === 0 && toBack.length === 0) {
      keep(stays)
      return
    }
    const state: EntryState = on ? 'on' : 'off'
    settling = true
    try {
      const result = registry.change((rows) => (on ? toBack : toOff).reduce<RegistryEdit>((done, node) => done.ok ? setState(done.entries, node, on ? markOf(node)?.was ?? 'on' : 'off') : done, { ok: true, entries: rows }))
      if (result.ok) {
        lastRefusal = undefined
        keep(on ? stays : [...stays, ...toOff.map((node): HeldRow => ({ id: node.id, key: node.key, was: node.state === 'ask' ? 'ask' : 'on' }))])
        log(on ? '[swarm] the Swarm node is switched on again: the Swarm row is on and read' : `[swarm] the Swarm node is switched off: ${row === undefined ? 'the Swarm row is not in the registry' : row.state === 'off' ? 'the Swarm row is Off in Integrations under Loading' : 'nothing reads the Swarm row (its reader is off, idle beside another bzz:// or revoked)'}, so nothing starts the node or answers its code`)
      } else {
        refuse(state, result.reason)
        keep(standing)
      }
    } finally {
      settling = false
    }
  }

  settle()
  return registry.onChange(settle)
}
