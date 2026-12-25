// Whether a synced client has stopped following the chain for good: one too far behind to catch up, as after days asleep, fails every head read and never recovers by itself.

/** How long the head reads fail before the client is replaced. */
const STOPPED_AFTER_MS = 5 * 60_000
/** And how many in a row, so the first reads after a computer wakes, before its network is back, replace nothing. */
const STOPPED_AFTER_FAILURES = 6

/** `failures` in a row since the head was last read, at `headReadAt` on the monotonic clock. */
export const hasStoppedFollowing = (failures: number, headReadAt: number): boolean => failures >= STOPPED_AFTER_FAILURES && performance.now() - headReadAt > STOPPED_AFTER_MS
