// Whether a synced client is to be replaced: one that has stopped following the chain for good (too far behind to catch up, as after days asleep, it fails every head read and never recovers by itself),
// and one that slept longer than a checkpoint of its chain may be old, which may still follow, from a committee that can no longer vouch for the chain.
import type { ChainParams } from '../chain-params.js'

/** How long the head reads fail before the client is replaced. */
const STOPPED_AFTER_MS = 5 * 60_000
/** And how many in a row, so the first reads after a computer wakes, before its network is back, replace nothing. */
const STOPPED_AFTER_FAILURES = 6

/** `failures` in a row since the head was last read, at `headReadAt` on the monotonic clock. */
export const hasStoppedFollowing = (failures: number, headReadAt: number): boolean => failures >= STOPPED_AFTER_FAILURES && performance.now() - headReadAt > STOPPED_AFTER_MS

/** Whether the head was last read, at `headReadAt` on the system clock (monotonic ones stand still in sleep), longer ago than a checkpoint may be old. */
export const hasOutlivedItsRoot = (headReadAt: number | undefined, chain: ChainParams): boolean => headReadAt !== undefined && Date.now() - headReadAt > chain.maxCheckpointAgeSeconds * 1000
