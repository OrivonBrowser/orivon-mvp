// The line a handler leaves in main's log when it cannot judge a request and so answers a refusal. A gate that fails does so for every request
// it sees until its source answers again, and `orivon://report` reads only the newest 1000 lines of the log (`log-ring.ts`), so one page of
// fifty requests would push out the line that said why the source failed. The first lines of a minute are written, the rest are counted,
// and the count is said once the minute ends (`minute-cap.ts`). A line names the failure by a closed word, never by its message: the
// message of an error a gate hits can be the address or the path of the request, which the log keeps out of the lines written about a refusal.

import { MinuteCap } from './minute-cap.js'
import type { MinuteCapOptions } from './minute-cap.js'

/** The lines of one handler written in a minute, before the rest are counted. */
export const CANCEL_LINES_PER_MINUTE = 3

/** The shape of the name of the errors the engine and Node throw: `TypeError`, `RangeError`, `AbortError`. A name of any other shape is not trusted to say nothing about the request. */
const ERROR_NAME = /^[A-Z][A-Za-z]{0,30}Error$/

/** What kind of failure `error` was, as a word that carries nothing the failure was about. */
export function failureWord (error: unknown): string {
  if (error instanceof Error && ERROR_NAME.test(error.name)) return error.name
  return error instanceof Error ? 'Error' : 'not an error'
}

export interface CancelLogOptions {
  /** Where a line goes; main's error log by default, which `orivon://report` reads. */
  readonly log?: (line: string) => void
  /** Testing only. */
  readonly clock?: Pick<MinuteCapOptions, 'now' | 'setTimer'>
}

/**
 * A writer for one handler's failure line: `what` says which handler failed and what it did about it, and each call adds the failure's
 * closed word, after a `detail` the caller may give that names no request. At most `CANCEL_LINES_PER_MINUTE` lines are written a minute; the requests past them are counted in one line.
 */
export function createCancelLog (what: string, options: CancelLogOptions = {}): (error: unknown, detail?: string) => void {
  const write = options.log ?? ((line: string) => { console.error(line) })
  // A line that cannot be written must not undo the refusal it reports: the caller answers its cancel whatever happens here.
  const log = (line: string): void => {
    try {
      write(line)
    } catch {
      // Nothing more can be said.
    }
  }
  const cap = new MinuteCap({ ...options.clock, limit: CANCEL_LINES_PER_MINUTE, leftOut: (count) => { log(`${what} (${String(count)} more requests in the last minute)`) } })
  return (error, detail) => {
    try {
      if (cap.admit()) log(`${what} (${detail === undefined ? '' : `${detail}, `}${failureWord(error)})`)
    } catch {
      // The count of a minute is lost; the refusal stands.
    }
  }
}
