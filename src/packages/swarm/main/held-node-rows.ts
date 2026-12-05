// The Swarm node's rows the package itself switched Off because the person's Swarm row was Off (`node-follows-row.ts`), kept in the profile's folder so that a restart tells that Off from one
// the person made in Integrations: only the rows listed here are switched On again when the Swarm row comes back. The file holds ids and the state each row was in, never a path and never a secret;
// a file that is missing or cannot be read holds nothing, so every row stays as it is. Tied to Electron only through the folder it is given.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'

/** The state a switched-off row goes back to: the one it was in. */
export type HeldState = 'on' | 'ask'

/** A node row the package switched Off, by the id and the key the registry knows it by. */
export interface HeldRow {
  readonly id: string
  readonly key: string
  readonly was: HeldState
}

/** Where the rows are kept: read once at the first look, written whenever the list changes. */
export interface HeldRows {
  readonly read: () => readonly HeldRow[]
  /** Throws when the rows cannot be kept; the caller says so and goes on with them in memory. */
  readonly write: (rows: readonly HeldRow[]) => void
}

/** The file beside the profile's other files. */
export const HELD_FILE = 'swarm-node-held.json'
/** More rows than the node's declaration has codes is a file that is not ours. */
const MAX_HELD = 16

function parse (text: string): HeldRow[] {
  const held = (JSON.parse(text) as { held?: unknown }).held
  if (!Array.isArray(held) || held.length > MAX_HELD) return []
  return held.flatMap((each): HeldRow[] => {
    const row = each as { id?: unknown, key?: unknown, was?: unknown } | null
    if (typeof row?.id !== 'string' || typeof row.key !== 'string') return []
    return [{ id: row.id, key: row.key, was: row.was === 'ask' ? 'ask' : 'on' }]
  })
}

/** The rows kept in `folder`: a missing, unreadable or foreign file reads as none. */
export function fileHeldRows (folder: string): HeldRows {
  const path = join(folder, HELD_FILE)
  return {
    read: () => {
      try {
        return parse(readFileSync(path, 'utf8'))
      } catch {
        return []
      }
    },
    write: (rows) => { writeFileAtomic(path, JSON.stringify({ held: rows })) }
  }
}

/** Rows kept for this run only: a private window, which keeps nothing, and a run with no folder. */
export function memoryHeldRows (): HeldRows {
  let rows: readonly HeldRow[] = []
  return { read: () => rows, write: (next) => { rows = next } }
}
