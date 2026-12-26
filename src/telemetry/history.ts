// The append-only, capped record of what has actually been transmitted --
// the data behind the in-product "what has been sent" page ADR-0004 makes
// non-optional ("Inspectable, meaning the browser contains a page listing
// everything sent so far"). See src/telemetry/README.md.
//
// THE ONE RULE THIS FILE EXISTS TO ENFORCE: an entry is written here only
// for a payload that was ACTUALLY sent, never one that was merely built or
// queued. transport.ts's attemptSend only ever hands back a `sent` value
// on a genuine successful send (see its SendResult doc comment); this
// module's contribution is to make that the ONLY thing it is capable of
// recording. recordSent takes one HistoryEntry, not a TelemetryPayload
// plus a "did it work" flag -- there is no call shape here that could
// record an attempt that failed.
//
// Pure, like every other module in this directory: no I/O, no clock of
// its own (the caller supplies sentAtMs, taken from wherever attemptSend
// read it), no electron or node:* import.

import { kindOfPayload, type SentPayload } from './disclosure.js'

/** What was sent, and when. `sentAtMs` is the sender's own success
 *  instant -- attemptSend's clock() reading at the moment it resolved
 *  true -- not a value this module invents. */
export interface HistoryEntry {
  readonly payload: SentPayload
  readonly sentAtMs: number
  /** How many messages of this report and month have gone, this newest one included; absent for one. */
  readonly times?: number
}

export interface HistoryState {
  readonly entries: readonly HistoryEntry[]
}

export const initialHistoryState: HistoryState = { entries: [] }

/**
 * How many entries the record retains before the oldest is dropped. There is
 * one per report and month, so 36 covers a year of the three reports without a
 * long-lived install growing the record forever. A caller may override it;
 * see recordSent.
 */
export const MAX_HISTORY_ENTRIES = 36

/**
 * Keeps at most the newest `max` items, dropping the oldest first.
 *
 * Shared by this module's own cap (recordSent, below) and transport.ts's
 * queue cap (enqueue) -- both are "cap a list to the newest N" for the
 * same reason (bound retained data against an unbounded offline stretch
 * or a long-lived install), so this is code-guidelines.md Rule 3's
 * "extract when the reason is shared" case, not two snippets that merely
 * look alike.
 */
export function keepNewest<T> (items: readonly T[], max: number): readonly T[] {
  return items.length <= max ? items : items.slice(items.length - max)
}

const sameReport = (a: SentPayload, b: SentPayload): boolean => a.period === b.period && kindOfPayload(a) === kindOfPayload(b)

/**
 * Appends `entry` in place of the earlier one of the same report and month:
 * each message is a running total, so the newest holds what the earlier ones
 * did, and `times` keeps how many went. Past the cap the OLDEST entries go
 * first.
 */
export function recordSent (state: HistoryState, entry: HistoryEntry, maxEntries: number = MAX_HISTORY_ENTRIES): HistoryState {
  const { payload, sentAtMs } = entry // a record that carries more (transport's SentRecord) keeps only what is shown
  const earlier = state.entries.filter((kept) => sameReport(kept.payload, payload))
  const times = earlier.reduce((sum, kept) => sum + (kept.times ?? 1), 1)
  const others = state.entries.filter((kept) => !sameReport(kept.payload, payload))
  return { entries: keepNewest([...others, { payload, sentAtMs, ...(times > 1 ? { times } : {}) }], maxEntries) }
}
