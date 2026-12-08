// The light client's root of trust: a finalized beacon block root. The
// release ships one; after each sync the host reports a newer one, stored
// here; when both have aged out, one fetched at run time from beacon servers
// that agreed (checkpoint-fetch.ts) is stored in the same place. The newest
// is used, and none past MAX_CHECKPOINT_AGE: the light client itself only
// warns about an old one. A slot's time and the age bound are a chain's
// (chain-params.ts); the constants here are mainnet's, which the release's
// checkpoint and the stored file are of. A chain that ships none, such as
// Gnosis, starts from the one fetched at run time alone (chooseRunTimeCheckpoint).

import { CHAIN_PARAMS } from '../../packages/helios/integration/chain-params.js'
import type { ChainParams } from '../../packages/helios/integration/chain-params.js'
import { BLOCK_ROOT_PATTERN } from '../../protocols/verifier-host/protocol.js'

export const MAINNET_GENESIS_SECONDS = CHAIN_PARAMS.mainnet.genesisSeconds
export const SECONDS_PER_SLOT = CHAIN_PARAMS.mainnet.secondsPerSlot
export const MAX_CHECKPOINT_AGE_SECONDS = CHAIN_PARAMS.mainnet.maxCheckpointAgeSeconds

/** A clock this far behind a checkpoint's own time is wrong, and so is any age computed from it. */
export const FUTURE_TOLERANCE_SECONDS = 15 * 60

export interface Checkpoint {
  readonly root: string
  /** Unix seconds of the checkpoint's slot. */
  readonly timestamp: number
}

/** What this install stored: the light client's own newer one, or one fetched at run time, with the servers that agreed on it. */
export interface StoredCheckpoint extends Checkpoint {
  readonly fetchedFrom?: readonly string[]
}

export type CheckpointSource = 'release' | 'this-install' | 'fetched'

export type CheckpointChoice =
  | { readonly ok: true, readonly checkpoint: Checkpoint, readonly source: CheckpointSource, readonly ageSeconds: number, readonly fetchedFrom?: readonly string[] }
  /** Every checkpoint is dated after this computer's clock. */
  | { readonly ok: false, readonly problem: 'clock-behind' }
  /** `skippedUnserved`: a newer checkpoint was left out because the beacon server has no bootstrap for it, so this is the newest one the server would start from. */
  | { readonly ok: false, readonly problem: 'too-old', readonly source: CheckpointSource, readonly ageSeconds: number, readonly fetchedFrom?: readonly string[], readonly skippedUnserved?: true }
  /** Every checkpoint at hand is one the beacon server would not start the light client from. */
  | { readonly ok: false, readonly problem: 'not-served', readonly source: CheckpointSource, readonly ageSeconds: number, readonly fetchedFrom?: readonly string[] }

/** The time of a slot of `chain`, mainnet when absent. */
export function slotTimestamp (slot: number, chain: ChainParams = CHAIN_PARAMS.mainnet): number {
  return chain.genesisSeconds + slot * chain.secondsPerSlot
}

/** The file stored in the profile, or undefined when it is missing or malformed. */
export function parseCheckpoint (value: unknown): Checkpoint | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { root, timestamp } = value as { root?: unknown, timestamp?: unknown }
  if (typeof root !== 'string' || !BLOCK_ROOT_PATTERN.test(root)) return undefined
  if (typeof timestamp !== 'number' || !Number.isSafeInteger(timestamp) || timestamp < MAINNET_GENESIS_SECONDS) return undefined
  return { root, timestamp }
}

/** The stored file, with the servers that agreed on it when it was fetched at run time. */
export function parseStoredCheckpoint (value: unknown): StoredCheckpoint | undefined {
  const checkpoint = parseCheckpoint(value)
  if (checkpoint === undefined) return undefined
  const { fetchedFrom } = value as { fetchedFrom?: unknown }
  const servers = Array.isArray(fetchedFrom) && fetchedFrom.length > 0 && fetchedFrom.length <= 8 && fetchedFrom.every((s) => typeof s === 'string' && s.length <= 200 && /^https?:\/\/[\w.-]+(:\d+)?$/.test(s))
    ? fetchedFrom as string[]
    : undefined
  return servers === undefined ? checkpoint : { ...checkpoint, fetchedFrom: servers }
}

interface Candidate { readonly checkpoint: Checkpoint, readonly source: CheckpointSource, readonly fetchedFrom?: readonly string[] }

function storedCandidate (stored: StoredCheckpoint): Candidate {
  const { fetchedFrom, ...checkpoint } = stored
  return fetchedFrom === undefined ? { checkpoint, source: 'this-install' } : { checkpoint, source: 'fetched', fetchedFrom }
}

/** `unserved` holds the roots the beacon server answered a bootstrap for with "not found" in this run: none of them is chosen. */
export function chooseCheckpoint (shipped: Checkpoint, stored: StoredCheckpoint | undefined, nowSeconds: number, maxAgeSeconds = MAX_CHECKPOINT_AGE_SECONDS, unserved: ReadonlySet<string> = new Set()): CheckpointChoice {
  return chooseAmong(stored === undefined ? [{ checkpoint: shipped, source: 'release' }] : [{ checkpoint: shipped, source: 'release' }, storedCandidate(stored)], nowSeconds, maxAgeSeconds, unserved)
}

/** For a chain whose release ships no checkpoint, because one would be past its age at install (Gnosis): the one fetched at run time, none past `maxAgeSeconds`. */
export function chooseRunTimeCheckpoint (fetched: StoredCheckpoint, nowSeconds: number, maxAgeSeconds: number, unserved: ReadonlySet<string> = new Set()): CheckpointChoice {
  return chooseAmong([storedCandidate(fetched)], nowSeconds, maxAgeSeconds, unserved)
}

function chooseAmong (all: readonly [Candidate, ...Candidate[]], nowSeconds: number, maxAgeSeconds: number, unserved: ReadonlySet<string>): CheckpointChoice {
  const candidates = all.filter(({ checkpoint }) => !unserved.has(checkpoint.root))
  if (candidates.length === 0) {
    const newest = all.reduce((a, b) => b.checkpoint.timestamp > a.checkpoint.timestamp ? b : a)
    return { ok: false, problem: 'not-served', source: newest.source, ageSeconds: Math.max(0, nowSeconds - newest.checkpoint.timestamp), ...(newest.fetchedFrom === undefined ? {} : { fetchedFrom: newest.fetchedFrom }) }
  }
  const usable = candidates.filter(({ checkpoint }) => checkpoint.timestamp <= nowSeconds + FUTURE_TOLERANCE_SECONDS)
  if (usable.length === 0) return { ok: false, problem: 'clock-behind' }
  // Ties go to the release's: two beacon APIs agreed on it before it shipped.
  const newest = usable.reduce((a, b) => b.checkpoint.timestamp > a.checkpoint.timestamp ? b : a)
  const ageSeconds = Math.max(0, nowSeconds - newest.checkpoint.timestamp)
  const fetchedFrom = newest.fetchedFrom === undefined ? {} : { fetchedFrom: newest.fetchedFrom }
  if (ageSeconds > maxAgeSeconds) return { ok: false, problem: 'too-old', source: newest.source, ageSeconds, ...fetchedFrom, ...(candidates.length < all.length && { skippedUnserved: true as const }) }
  return { ok: true, checkpoint: newest.checkpoint, source: newest.source, ageSeconds, ...fetchedFrom }
}
