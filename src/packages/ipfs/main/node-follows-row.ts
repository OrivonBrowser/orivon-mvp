// The IPFS node runs only while the person's node row is on and read: the row of "Load sites from" that reads IPFS through the node on this computer, while the package's reader
// holds ipfs://. The node is an integration of its own, a page the browser starts with itself once any row of it is not Off and which holds its API port from then on, so a person
// who chose public gateways would otherwise have a node listening and answering the first connection. This keeps the node's rows in step with the person's: every row that is not
// Off, an Ask row as well as an On one, is switched Off whenever the node row is Off, is not read (its reader is off, idle beside another ipfs:// or revoked) or is not in the
// registry (a packet that arrives late brings its rows in whatever order), and put back when the node row is on and read, but only the rows this switched Off itself, each to the
// state it was in, from a record it keeps across starts. A row the person switched Off in Integrations is never turned on here, whatever the node row does, and one the person
// turns on while the node row is on stays as they set it. Tied to Electron through the registry service it reads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { claimedRows } from '../../../integrations/claimed-schemes.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange' | 'revocationOf' | 'blockedFiles' | 'holdsUnreadableId'>

/** The state a switched-off row goes back to: the one it was in, an On row or an Ask row (both let the node's page start). */
export type HeldState = 'on' | 'ask'

/** A row of the node that the follower switched Off itself: the registry's name for it (id and key) and the state it was in. */
export interface OwnedOff {
  readonly name: string
  readonly was: HeldState
}

/** Where the rows are kept: read once at the start, written whenever the list changes. */
export interface OwnedOffs {
  readonly read: () => readonly OwnedOff[]
  readonly write: (rows: readonly OwnedOff[]) => void
}

/** The name the record keeps of a row: the id and the key together, since the node's rows share an id. */
const nameOf = (row: Pick<IntegrationEntry, 'id' | 'key'>): string => `${row.key}\n${row.id}`

/** The most rows the record holds: a node declares a handful of codes. */
const MAX_OWNED = 16
/** The file in the profile's folder where the record is kept. */
export const OWNED_OFFS_FILE = 'ipfs-node-follow.json'

/** A record that lives for the run: with no profile folder to keep it in. */
export function memoryOwnedOffs (): OwnedOffs {
  let kept: readonly OwnedOff[] = []
  return { read: () => kept, write: (rows) => { kept = rows } }
}

function parse (text: string): OwnedOff[] {
  const parsed: unknown = JSON.parse(text)
  const rows = typeof parsed === 'object' && parsed !== null ? (parsed as { rows?: unknown }).rows : undefined
  if (!Array.isArray(rows)) return []
  return rows.slice(0, MAX_OWNED).flatMap((each): OwnedOff[] => {
    const row = each as { name?: unknown, was?: unknown } | null
    if (typeof row?.name !== 'string' || row.name.length > 600 || (row.was !== 'on' && row.was !== 'ask')) return []
    return [{ name: row.name, was: row.was }]
  })
}

/** A record kept in `folder`. A file that is missing or cannot be read holds nothing, so no row is put back on its account; a write that fails is lost for this start only. */
export function fileOwnedOffs (folder: string, log: (message: string) => void = (message) => { console.warn(message) }): OwnedOffs {
  const path = join(folder, OWNED_OFFS_FILE)
  return {
    read: () => {
      try {
        return parse(readFileSync(path, 'utf8'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[ipfs] the record of the node's rows switched off could not be read, so none is put back: ${String(error)}`)
        return []
      }
    },
    write: (rows) => {
      try {
        writeFileAtomic(path, JSON.stringify({ version: 1, rows }))
      } catch (error) {
        log(`[ipfs] the record of the node's rows switched off was not kept: ${String(error)}`)
      }
    }
  }
}

/**
 * Keeps the rows of the node's integration, the one this package added from `origin`, as the person's node row says, now and at every change of the registry. Returns how to stop.
 * A refusal (rows that cannot be kept, a private window) leaves the node's rows as they are and is logged once for each reason.
 */
export function followNodeRow (registry: NodeRowRegistry, origin: string, owned: OwnedOffs = memoryOwnedOffs(), log: (message: string) => void = (message) => { console.warn(message) }): () => void {
  const personsRow = loadRowEntryId(origin, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW)
  const isNodeRow = (entry: IntegrationEntry): boolean => entry.type === 'network-node' && !entry.builtIn && entry.origin === origin && entry.declaration?.id === IPFS_NODE_DECLARATION_ID
  let settling = false
  let lastRefusal: string | undefined
  /** The record as last read or written: the file is read once, at the start. */
  let record: readonly OwnedOff[] = [...owned.read()]

  const keep = (rows: readonly OwnedOff[]): void => {
    const next = [...new Map(rows.map((row) => [row.name, row] as const)).values()].sort((a, b) => a.name.localeCompare(b.name))
    if (JSON.stringify(next) === JSON.stringify(record)) return
    record = next
    owned.write(next)
  }

  const settle = (): void => {
    if (settling) return
    const entries = registry.entries()
    const row = entries.find((entry) => entry.id === personsRow)
    // On while the person's node row is not Off and is read: its reader is the one in use for ipfs://, on and not revoked. A reader switched Off alone, or left idle by another
    // integration that holds ipfs://, leaves the node row's own state as it was and reads nothing from the node.
    const on = row !== undefined && row.state !== 'off' && claimedRows(entries, registry.revocationOf).some((claimed) => claimed.row === row.id)
    const nodes = entries.filter(isNodeRow)
    // What the follower switched Off and is still Off. A row the person turned on since is theirs now and leaves the record, and so does one that is gone from the registry (removed,
    // or dropped by an update): it may come back Off by the person's choice, and a mark of the row it was would turn it on. A row is gone only when the registry was read: while a file of
    // it cannot be used, or the registry keeps a row of that very id as the file has it (from a newer build, or past the cap), the registry holds fewer rows than the person has, so a row it
    // lacks is not known to be gone and its mark stands. An unread row of the site that is not the row's own says nothing of it.
    const blocked = registry.blockedFiles().length > 0
    const mayReturn = (mark: OwnedOff): boolean => blocked || registry.holdsUnreadableId(mark.name.slice(mark.name.indexOf('\n') + 1))
    const stateOf = new Map(nodes.map((node) => [nameOf(node), node.state] as const))
    const standing = record.filter((mark) => stateOf.has(mark.name) ? stateOf.get(mark.name) === 'off' : mayReturn(mark))
    const markOf = (node: IntegrationEntry): OwnedOff | undefined => standing.find((mark) => mark.name === nameOf(node))
    // A node row of the same code that is On is the person's own choice of a node, which this never makes idle: the mark of a row beside it is let go, and the row stays Off.
    const runBySomeoneElse = (node: IntegrationEntry): boolean => entries.some((other) => other.type === 'network-node' && other.key === node.key && other.id !== node.id && other.state === 'on')
    // Every row that lets the node's page start is switched Off, an Ask row as well as an On one; only a row this switched Off goes back, to the state it was in.
    const toOff = on ? [] : nodes.filter((node) => node.state !== 'off')
    const toBack = on ? nodes.filter((node) => markOf(node) !== undefined && !runBySomeoneElse(node)) : []
    const letGo = on ? nodes.filter((node) => markOf(node) !== undefined && runBySomeoneElse(node)) : []
    const stays = standing.filter((mark) => ![...toBack, ...letGo].some((node) => nameOf(node) === mark.name))
    if (toOff.length === 0 && toBack.length === 0) {
      keep(stays)
      return
    }
    const state: EntryState = on ? 'on' : 'off'
    // A row is recorded before it is switched Off, so a stop between the two leaves a record of a row that is still on, which is dropped at the next look, and never a row Off with no record.
    if (!on) keep([...stays, ...toOff.map((node): OwnedOff => ({ name: nameOf(node), was: node.state === 'ask' ? 'ask' : 'on' }))])
    settling = true
    try {
      const result = registry.change((rows) => (on ? toBack : toOff).reduce<RegistryEdit>((edit, node) => edit.ok ? setState(edit.entries, node, on ? markOf(node)?.was ?? 'on' : 'off') : edit, { ok: true, entries: rows }))
      if (result.ok) {
        lastRefusal = undefined
        if (on) keep(stays)
      } else {
        keep(standing)
        if (result.reason !== lastRefusal) {
          lastRefusal = result.reason
          log(`[ipfs] the IPFS node's rows could not be switched ${state} to follow the node row (${result.reason})`)
        }
      }
    } finally {
      settling = false
    }
  }

  settle()
  return registry.onChange(settle)
}
