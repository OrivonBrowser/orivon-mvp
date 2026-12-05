// The IPFS node runs only while the person's node row is on: the row of "Load sites from" that reads IPFS through the node on this computer. The node is an integration of its
// own, a page the browser starts with itself once any row of it is not Off and which holds its API port from then on, so a person who chose public gateways would otherwise have
// a node listening and answering the first connection. This keeps the node's rows in step with the person's: they are switched Off whenever the node row is Off or not in the
// registry (a packet that arrives late brings its rows in whatever order), and put back On when the node row is on, but only the rows this switched Off itself, which it keeps
// a record of across starts. A row the person switched Off in Integrations is never turned On here, whatever the node row does, and one the person turns On while the node row
// is on stays as they set it. Tied to Electron through the registry service it reads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange'>

/** The rows of the node that the follower switched Off itself, each as the registry names a row: its id and its key. */
export interface OwnedOffs {
  readonly read: () => readonly string[]
  readonly write: (rows: readonly string[]) => void
}

/** The name the record keeps of a row: the id and the key together, since the node's rows share an id. */
const nameOf = (row: Pick<IntegrationEntry, 'id' | 'key'>): string => `${row.key}\n${row.id}`

/** The most rows the record holds: a node declares a handful of codes. */
const MAX_OWNED = 16
/** The file in the profile's folder where the record is kept. */
export const OWNED_OFFS_FILE = 'ipfs-node-follow.json'

/** A record that lives for the run: with no profile folder to keep it in. */
export function memoryOwnedOffs (): OwnedOffs {
  let kept: readonly string[] = []
  return { read: () => kept, write: (rows) => { kept = rows } }
}

/** A record kept in `folder`. A file that is missing or cannot be read holds nothing, so no row is put back On on its account; a write that fails is lost for this start only. */
export function fileOwnedOffs (folder: string, log: (message: string) => void = (message) => { console.warn(message) }): OwnedOffs {
  const path = join(folder, OWNED_OFFS_FILE)
  return {
    read: () => {
      try {
        const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
        const rows = typeof parsed === 'object' && parsed !== null ? (parsed as { rows?: unknown }).rows : undefined
        return Array.isArray(rows) ? rows.filter((row): row is string => typeof row === 'string' && row.length <= 600).slice(0, MAX_OWNED) : []
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[ipfs] the record of the node's rows switched off could not be read, so none is put back on: ${String(error)}`)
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
  let record: readonly string[] = [...owned.read()].sort()

  const keep = (rows: readonly string[]): void => {
    const next = [...new Set(rows)].sort()
    if (JSON.stringify(next) === JSON.stringify(record)) return
    record = next
    owned.write(next)
  }

  const settle = (): void => {
    if (settling) return
    const entries = registry.entries()
    const row = entries.find((entry) => entry.id === personsRow)
    const on = row !== undefined && row.state !== 'off'
    const nodes = entries.filter(isNodeRow)
    // What the follower switched Off and is still Off. A row the person turned On since is theirs now and leaves the record; one not in the registry (yet) stays in it.
    const stateOf = new Map(nodes.map((node) => [nameOf(node), node.state] as const))
    const standing = record.filter((name) => (stateOf.get(name) ?? 'off') === 'off')
    const ours = nodes.filter((node) => node.state === 'off' && standing.includes(nameOf(node)))
    // Put back On: only a row the follower switched Off, and only for a code no other node row already runs, so the person's own choice of a node is never made idle by this.
    const targets = on
      ? ours.filter((node) => !entries.some((other) => other.type === 'network-node' && other.key === node.key && other.id !== node.id && other.state === 'on'))
      : nodes.filter((node) => node.state === 'on')
    if (targets.length === 0) {
      keep(standing)
      return
    }
    const state: EntryState = on ? 'on' : 'off'
    const names = targets.map(nameOf)
    // A row is recorded before it is switched Off, so a stop between the two leaves a record of a row that is still On, which is dropped at the next look, and never a row Off with no record.
    if (!on) keep([...standing, ...names])
    settling = true
    try {
      const result = registry.change((rows) => targets.reduce<RegistryEdit>((edit, node) => edit.ok ? setState(edit.entries, node, state) : edit, { ok: true, entries: rows }))
      if (result.ok) {
        lastRefusal = undefined
        if (on) keep(standing.filter((name) => !names.includes(name)))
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
