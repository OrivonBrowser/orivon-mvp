// The package's own integrations run only while the row of "Load sites from" they serve is the person's choice and read: the row that reads IPFS through the node on this computer, while
// the package's reader holds ipfs://, and the row that reads it through public gateways. Each integration is a page the browser starts with itself once any row of it is not Off, so a
// person who chose public gateways would otherwise have a node listening and answering the first connection, and a person who did not say yes to the gateways would have a site's code
// read asked of them. A follower keeps the rows of one integration in step with the person's row: every row that is not Off, an Ask row as well as an On one, is switched Off whenever
// the person's row does not allow it (see `FollowSpec`), is not read (its reader is off, idle beside another ipfs:// or revoked) or is not in the registry (a packet that arrives late
// brings its rows in whatever order), and put back when the row allows it and is read, but only the rows this switched Off itself, each to the state it was in, from a record it keeps
// across starts. A row the person switched Off in Integrations is never turned on here, whatever the person's row does, and one the person turns on while their row allows it stays as they
// set it. Tied to Electron through the registry service it reads.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { claimedRows } from '../../../integrations/claimed-schemes.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../../integrations/registry-edit.js'
import type { EntryState, IntegrationEntry } from '../../../integrations/registry-model.js'
import type { IntegrationsService } from '../../../main/integrations/integrations-service.js'
import { GATEWAYS_ROW, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { IPFS_NODE_DECLARATION_ID } from '../node/declaration.js'
import { IPFS_TUNNEL_DECLARATION_ID } from '../tunnel/declaration.js'

/** What the follower reads of the registry and changes in it. */
export type NodeRowRegistry = Pick<IntegrationsService, 'entries' | 'change' | 'onChange' | 'revocationOf' | 'blockedFiles' | 'holdsUnreadableId' | 'inStep'>

/** The state a switched-off row goes back to: the one it was in, an On row or an Ask row (both let the integration's page start). */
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

/** The name the record keeps of a row: the id and the key together, since an integration's rows share an id. */
const nameOf = (row: Pick<IntegrationEntry, 'id' | 'key'>): string => `${row.key}\n${row.id}`

/** The most rows the record holds: an integration declares a handful of codes. */
const MAX_OWNED = 16
/** The file in the profile's folder where the node's record is kept, and the tunnel reads' (one file each: a follower writes only its own rows). */
export const OWNED_OFFS_FILE = 'ipfs-node-follow.json'
export const TUNNEL_OWNED_OFFS_FILE = 'ipfs-tunnel-follow.json'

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

/** A record kept in `folder`, in `file`. A file that is missing or cannot be read holds nothing, so no row is put back on its account; a write that fails is lost for this start only. */
export function fileOwnedOffs (folder: string, log: (message: string) => void = (message) => { console.warn(message) }, file: string = OWNED_OFFS_FILE): OwnedOffs {
  const path = join(folder, file)
  return {
    read: () => {
      try {
        return parse(readFileSync(path, 'utf8'))
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[ipfs] the record of the rows switched off (${file}) could not be read, so none is put back: ${String(error)}`)
        return []
      }
    },
    write: (rows) => {
      try {
        writeFileAtomic(path, JSON.stringify({ version: 1, rows }))
      } catch (error) {
        log(`[ipfs] the record of the rows switched off (${file}) was not kept: ${String(error)}`)
      }
    }
  }
}

/** Which rows follow which row of the person's, and what the person's row has to say for them to be on. */
export interface FollowSpec {
  /** The registry id of the person's row the rows follow. */
  readonly personsRow: string
  /** Whether an entry is a row that follows it. */
  readonly follows: (entry: IntegrationEntry) => boolean
  /** Whether the state of the person's row lets the rows be on. */
  readonly allows: (state: EntryState) => boolean
  /** Whether a row of the same code that another integration brings and the person turned On is their own choice, which these rows never make idle: a node answers a call another node could serve. */
  readonly yieldsToAnother: boolean
  /** How the rows and the row are named in the line logged when the registry refuses a change. */
  readonly words: { readonly rows: string, readonly row: string }
  /**
   * Set on rows whose only switch is the person's row: the registry then draws them in Integrations with no switch, says they follow the row this names as part of a sentence, and refuses a
   * request to switch them (`IntegrationsService.inStep`). Left unset, the person may switch the rows too, and the follower yields to a choice that the person's row allows.
   */
  readonly inStepWith?: string
}

const isRowOf = (origin: string, declaration: string) => (entry: IntegrationEntry): boolean => entry.type === 'network-node' && !entry.builtIn && entry.origin === origin && entry.declaration?.id === declaration

/** The node's rows follow the node row: they are on while it is not Off (an Ask row lets the node start too, since the node listens either way). */
export const nodeFollowSpec = (origin: string): FollowSpec => ({
  personsRow: loadRowEntryId(origin, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW),
  follows: isRowOf(origin, IPFS_NODE_DECLARATION_ID),
  allows: (state) => state !== 'off',
  yieldsToAnother: true,
  words: { rows: "the IPFS node's rows", row: 'the node row' }
})

/**
 * The row that reads for a website on a tunnel follows the gateways row: it is on only while that row is On. It reads the public gateways for a call a site's code makes, which has no page to
 * ask the person on, so the gateways row on Ask, which asks before each page it loads, lets none through: an Ask counts as Off here. A gateway learns which content a call reads even through
 * the tunnel, so the person who did not say yes to the gateways has none asked. It answers only a call that serves a tunnel, so another node of the same code never makes it idle.
 */
export const tunnelFollowSpec = (origin: string): FollowSpec => ({
  personsRow: loadRowEntryId(origin, IPFS_DECLARATION_ID, IPFS_RECORD, GATEWAYS_ROW),
  follows: isRowOf(origin, IPFS_TUNNEL_DECLARATION_ID),
  allows: (state) => state === 'on',
  yieldsToAnother: false,
  words: { rows: 'the rows that read for a site on a tunnel', row: 'the gateways row' },
  inStepWith: 'the gateways row of Load sites from'
})

/** Keeps the node's rows, of the integration this package added from `origin`, as the person's node row says (`nodeFollowSpec`). */
export const followNodeRow = (registry: NodeRowRegistry, origin: string, owned: OwnedOffs = memoryOwnedOffs(), log: (message: string) => void = (message) => { console.warn(message) }): (() => void) =>
  followRows(registry, origin, nodeFollowSpec(origin), owned, log)

/** Keeps the row that reads for a website on a tunnel as the person's gateways row says (`tunnelFollowSpec`). */
export const followTunnelRow = (registry: NodeRowRegistry, origin: string, owned: OwnedOffs = memoryOwnedOffs(), log: (message: string) => void = (message) => { console.warn(message) }): (() => void) =>
  followRows(registry, origin, tunnelFollowSpec(origin), owned, log)

/**
 * Starts both followers of the package added from `origin`: the node's rows follow the node row, and the row that reads for a website on a tunnel follows the gateways row. Each keeps its record in a file of
 * `folder`; with no folder (a private window, whose rows are its own copies and never the profile's) the records live for the run. Returns how to stop.
 */
export function followIpfsRows (registry: NodeRowRegistry, origin: string, folder?: string, log?: (message: string) => void): () => void {
  const stops = [
    followNodeRow(registry, origin, folder === undefined ? memoryOwnedOffs() : fileOwnedOffs(folder, log, OWNED_OFFS_FILE), log),
    followTunnelRow(registry, origin, folder === undefined ? memoryOwnedOffs() : fileOwnedOffs(folder, log, TUNNEL_OWNED_OFFS_FILE), log)
  ]
  return () => { for (const stop of stops) stop() }
}

/**
 * Keeps the rows `spec` names, of the integrations this package added from `origin`, as the person's row says, now and at every change of the registry. Returns how to stop.
 * A refusal (rows that cannot be kept, a private window) leaves the rows as they are and is logged once for each reason.
 */
export function followRows (registry: NodeRowRegistry, origin: string, spec: FollowSpec, owned: OwnedOffs = memoryOwnedOffs(), log: (message: string) => void = (message) => { console.warn(message) }): () => void {
  const { personsRow } = spec
  const release = spec.inStepWith === undefined ? undefined : registry.inStep.keep({ origin, keeps: spec.follows, follows: spec.inStepWith })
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
    // On while the person's row allows it and is read: its reader is the one in use for ipfs://, on and not revoked. A reader switched Off alone, or left idle by another
    // integration that holds ipfs://, leaves the row's own state as it was and reads nothing through it.
    const on = row !== undefined && spec.allows(row.state) && claimedRows(entries, registry.revocationOf).some((claimed) => claimed.row === row.id)
    const nodes = entries.filter(spec.follows)
    // What the follower switched Off and is still Off. A row the person turned on since is theirs now and leaves the record, and so does one that is gone from the registry (removed,
    // or dropped by an update): it may come back Off by the person's choice, and a mark of the row it was would turn it on. A row is gone only when the registry was read: while a file of
    // it cannot be used, or the registry keeps a row of that very id as the file has it (from a newer build, or past the cap), the registry holds fewer rows than the person has, so a row it
    // lacks is not known to be gone and its mark stands. An unread row of the site that is not the row's own says nothing of it.
    const blocked = registry.blockedFiles().length > 0
    const mayReturn = (mark: OwnedOff): boolean => blocked || registry.holdsUnreadableId(mark.name.slice(mark.name.indexOf('\n') + 1))
    const stateOf = new Map(nodes.map((node) => [nameOf(node), node.state] as const))
    const standing = record.filter((mark) => stateOf.has(mark.name) ? stateOf.get(mark.name) === 'off' : mayReturn(mark))
    const markOf = (node: IntegrationEntry): OwnedOff | undefined => standing.find((mark) => mark.name === nameOf(node))
    // A node row of the same code that is On and that another integration brought is the person's own choice of a node, which this never makes idle: the mark of a row beside it is let go, and the row
    // stays Off. A row of this package's own other integrations is no such choice: the reads for a site on a tunnel answer only a call that serves a tunnel, so they never stand in for the node.
    const runBySomeoneElse = (node: IntegrationEntry): boolean => spec.yieldsToAnother && entries.some((other) => other.type === 'network-node' && other.origin !== origin && other.key === node.key && other.id !== node.id && other.state === 'on')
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
          log(`[ipfs] ${spec.words.rows} could not be switched ${state} to follow ${spec.words.row} (${result.reason})`)
        }
      }
    } finally {
      settling = false
    }
  }

  settle()
  const stop = registry.onChange(settle)
  return () => { stop(); release?.() }
}
