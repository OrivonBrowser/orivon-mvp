// What a Delete did to the announces and lasting addresses a site had, as a report and the log state it: counts and fixed words only. A content id, a key, a
// label, a name or a principal has no place here, in the log line each outcome writes or in the report. Durable: no Electron.
import type { KeyedPrincipalsReading } from './keyed-principals.js'

/**
 * `unprovided`: a root the site announced was withdrawn. `unprovide-failed`: one could not be. `dropped`: a principal's lasting addresses were deleted.
 * `kept-by-choice`: the person left them. `not-reachable`: the node could not be asked, so they stay and are owed for removal. `failed`: the node refused, or the
 * record could not be written.
 */
export type ForgetOutcome = 'unprovided' | 'unprovide-failed' | 'dropped' | 'kept-by-choice' | 'not-reachable' | 'failed'
const OUTCOMES: readonly ForgetOutcome[] = ['unprovided', 'unprovide-failed', 'dropped', 'kept-by-choice', 'not-reachable', 'failed']

export class ForgetStats {
  readonly #counts: Record<ForgetOutcome, number> = Object.fromEntries(OUTCOMES.map((outcome) => [outcome, 0])) as Record<ForgetOutcome, number>
  #keyed: (() => KeyedPrincipalsReading) | undefined

  constructor (private readonly log: (line: string) => void) {}

  note (outcome: ForgetOutcome, by = 1): void {
    if (by <= 0) return
    this.#counts[outcome] += by
    this.log(`[ipfs-announce] delete: ${outcome}`)
  }

  /** Where the record of who made a lasting address is read from, for the counts a report carries beside the outcomes. */
  watchKeyed (reader: () => KeyedPrincipalsReading): void {
    this.#keyed = reader
  }

  /** The outcomes so far, and how many principals have made a lasting address, how many are owed for removal and whether the record is unusable (1 or 0). */
  reading (): Readonly<Record<string, number>> {
    const keyed = this.#keyed?.()
    return { ...this.#counts, keyed: keyed?.principals ?? 0, owed: keyed?.owed ?? 0, 'record-blocked': keyed?.blocked === true ? 1 : 0 }
  }
}

/** The process's own: the Delete counts into it, and the report reads it. */
export const forgetStats = new ForgetStats((line) => { console.log(line) })
