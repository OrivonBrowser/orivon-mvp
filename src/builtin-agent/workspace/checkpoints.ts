// The pure half of the workspace's checkpoints: what a checkpoint holds, what changed between two states, when a step needs one, and which are
// dropped to keep the ring and the bytes only they hold within their bounds.
import { MAX_CHECKPOINTS, MAX_HISTORY_BYTES, MAX_SUMMARY_PATHS } from './bounds.js'

/** One file as the workspace holds it: its content is the version, which a change replaces and an unchanged file keeps. */
export interface HeldEntry {
  readonly path: string
  readonly version: number
  readonly bytes: number
}

/** The files as they were before a step changed any, or before a restore. */
export interface Checkpoint {
  readonly seq: number
  readonly kind: 'step' | 'restore'
  /** The task and the step (counted from 1) it was taken for; the task is empty for a restore. */
  readonly task: string
  readonly step: number
  /** The first words of what the task was asked, to tell tasks apart. */
  readonly note: string
  readonly at: number
  readonly files: readonly HeldEntry[]
}

export interface StepKey {
  readonly task: string
  readonly step: number
  readonly note: string
}

export interface Changes {
  readonly added: readonly string[]
  readonly changed: readonly string[]
  readonly removed: readonly string[]
}

/** What differs from `from` to `to`, each list by path. */
export function diffManifests (from: readonly HeldEntry[], to: readonly HeldEntry[]): Changes {
  const before = new Map(from.map((entry) => [entry.path, entry.version]))
  const after = new Map(to.map((entry) => [entry.path, entry.version]))
  const byPath = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0
  return {
    added: [...after.keys()].filter((path) => !before.has(path)).sort(byPath),
    changed: [...after].filter(([path, version]) => before.has(path) && before.get(path) !== version).map(([path]) => path).sort(byPath),
    removed: [...before.keys()].filter((path) => !after.has(path)).sort(byPath)
  }
}

export const isSame = (from: readonly HeldEntry[], to: readonly HeldEntry[]): boolean => {
  const { added, changed, removed } = diffManifests(from, to)
  return added.length + changed.length + removed.length === 0
}

export interface Summary {
  readonly added: number
  readonly changed: number
  readonly removed: number
  /** The first paths of each, for the person to recognise. */
  readonly paths: { readonly added: readonly string[], readonly changed: readonly string[], readonly removed: readonly string[] }
}

export function summarise (changes: Changes): Summary {
  const first = (paths: readonly string[]): string[] => paths.slice(0, MAX_SUMMARY_PATHS)
  return {
    added: changes.added.length,
    changed: changes.changed.length,
    removed: changes.removed.length,
    paths: { added: first(changes.added), changed: first(changes.changed), removed: first(changes.removed) }
  }
}

/** Whether a change in step `key` needs a checkpoint first: the newest one is not already the one taken before this step's first change. */
export const needsCheckpoint = (newest: Checkpoint | undefined, key: StepKey): boolean =>
  newest === undefined || newest.kind !== 'step' || newest.task !== key.task || newest.step !== key.step

/** The bytes only checkpoints hold: each version a checkpoint names that no file has now, counted once. */
export function historyBytes (checkpoints: readonly Checkpoint[], current: readonly HeldEntry[]): number {
  const live = new Set(current.map((entry) => entry.version))
  const seen = new Map<number, number>()
  for (const checkpoint of checkpoints) for (const entry of checkpoint.files) if (!live.has(entry.version)) seen.set(entry.version, entry.bytes)
  let total = 0
  for (const bytes of seen.values()) total += bytes
  return total
}

/** The checkpoints to drop, oldest first, so the rest are within `MAX_CHECKPOINTS` and `MAX_HISTORY_BYTES`. The newest is never dropped. */
export function overflow (checkpoints: readonly Checkpoint[], current: readonly HeldEntry[]): number[] {
  const kept = [...checkpoints].sort((a, b) => a.seq - b.seq)
  const dropped: number[] = []
  while (kept.length > 1 && (kept.length > MAX_CHECKPOINTS || historyBytes(kept, current) > MAX_HISTORY_BYTES)) {
    const oldest = kept.shift() as Checkpoint
    dropped.push(oldest.seq)
  }
  return dropped
}

/** The versions something still names: a file now or a checkpoint. */
export function referenced (checkpoints: readonly Checkpoint[], current: readonly HeldEntry[]): Set<number> {
  return new Set([...current, ...checkpoints.flatMap((checkpoint) => checkpoint.files)].map((entry) => entry.version))
}
