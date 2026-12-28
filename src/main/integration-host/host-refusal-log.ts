// What the pool says to the log when it refuses a start, or a host fails to open: the first refusal of a host for a reason is one line with its cause, the one at `REFUSAL_LINES_UP_TO` says
// how many there have been and that no more are written, so a page that asks again and again of a host that stays refused writes no unbounded run of lines. No Electron.
import type { Principal } from '../../broker/policy/principal.js'
import type { AcquireResult, Refusal } from './host-pool.js'

/** The refusals of one kind to one host after which the log says how many there have been and writes no more of them, for the run. */
export const REFUSAL_LINES_UP_TO = 10

export interface RefusalLog {
  /** Says a host was not started, once for a host and a reason, and once more at `REFUSAL_LINES_UP_TO`. */
  readonly tellNotStarted: (principal: Principal, reason: Refusal | 'failed', cause: string) => void
  /** The answer of a refused start, its cause told as `tellNotStarted` tells it. */
  readonly refuse: (principal: Principal, reason: Refusal, cause: string) => AcquireResult
  /** The cause of a spec that read as none: the check that gave no answer, and why when the caller says. */
  readonly noSpec: (when: string, whyNone: (() => string | undefined) | undefined) => string
}

/** `named` writes a principal as a line of the log calls it (a private session's lines never carry the site that offered it). */
export function createRefusalLog (log: ((message: string) => void) | undefined, named: (principal: Principal) => string): RefusalLog {
  /** How many starts of each host have been refused for each reason, by principal and reason, for the run. */
  const refusals = new Map<string, number>()
  const tellNotStarted = (principal: Principal, reason: Refusal | 'failed', cause: string): void => {
    const key = `${principal}\n${reason}`
    const count = (refusals.get(key) ?? 0) + 1
    refusals.set(key, count)
    if (count === 1) log?.(`[integration-host] ${named(principal)}: its host was not started (${reason}): ${cause}`)
    else if (count === REFUSAL_LINES_UP_TO) log?.(`[integration-host] ${named(principal)}: its host was not started (${reason}) ${String(count)} times in this run; no more lines of it are written`)
  }
  const refuse = (principal: Principal, reason: Refusal, cause: string): AcquireResult => {
    tellNotStarted(principal, reason, cause)
    return { ok: false, reason }
  }
  const noSpec = (when: string, whyNone: (() => string | undefined) | undefined): string => {
    let why: string | undefined
    try {
      why = whyNone?.()
    } catch {
      why = undefined
    }
    return `the check that reads the spec it starts from (an installed row, a site's own copy or an install's test) gave none ${when}${why === undefined ? '' : `: ${why}`}`
  }
  return { tellNotStarted, refuse, noSpec }
}
