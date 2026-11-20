// What the browser writes to its debugging log of the calls of one integration that failed. The asker of a call is told `unavailable` and nothing more, so these lines are where
// the developer of the integration reads why: the words the function gave, the grant that was not held, the deadline the browser enforced.
import { fail } from '../../broker/errors.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { MAX_FAILURE_DETAIL, failureDetailOf } from '../../integrations/host-protocol.js'
import { createHostConsoleLimit } from './host-console.js'

/** What the log says of a call the browser's deadline ended. */
export const DEADLINE_WORDS = 'the integration did not answer before the call\'s deadline'
/** A call the router gives up on at its deadline reaches the channel as an abandoned one a few milliseconds either side of `deadlineAt`; one abandoned this near it was ended by the deadline. */
const DEADLINE_SLACK_MS = 50

export interface FailureLog {
  /** One line about a call that failed: who, which call, the code it ended with and, when there are any, the words the integration (or the browser) gave. */
  readonly note: (what: string, code: OrivonErrorCode, words: string | undefined) => void
  /** The words of a thrown error as a line carries them: one line of text, cut at the limit; undefined when it gave none. */
  readonly wordsOf: (error: unknown) => string | undefined
  /** A `use` of `code` that came back null, and whether a provider answers the code (so the person's grant is what is missing) or nothing does. */
  readonly useRefused: (code: string, provided: boolean) => void
  /** A call that was withdrawn: said as a timeout when it was withdrawn at its deadline, which is how the router ends a call the document left unanswered, and nothing when its asker left. */
  readonly withdrawn: (what: string, deadlineAt: number) => void
  /** Writes the line for a failure the browser ruled itself and returns the error that ends the call with `message`. */
  readonly ended: (what: string, code: OrivonErrorCode, words: string, message: string) => Error
}

/** A log for `principal`'s calls. A document that fails in a loop costs twenty lines a minute, as a page that writes to its console does; the line is long enough for the words of a failure and what names the call. Without `write` nothing is written. */
export function createFailureLog (principal: Principal, write: ((message: string) => void) | undefined, now: () => number): FailureLog {
  const say = createHostConsoleLimit((text) => { write?.(text) }, now, { messageLimit: MAX_FAILURE_DETAIL + 512, leftOut: `more lines about the calls of ${principal} are left out until the minute ends` })
  const note: FailureLog['note'] = (what, code, words) => { say(`[integration-host] ${principal} ${what} failed (${code})${words === undefined ? '' : `: ${words}`}`) }
  return {
    note,
    wordsOf: (error) => failureDetailOf(error instanceof Error ? error.message : undefined),
    // Nothing but a `null` says no: the integration is told neither why nor whether it was the person's answer.
    useRefused: (code, provided) => { say(`[integration-host] ${principal} use(${code}) -> null: ${provided ? 'not granted' : 'unavailable, nothing answers this code'}`) },
    withdrawn: (what, deadlineAt) => { if (now() + DEADLINE_SLACK_MS >= deadlineAt) note(what, 'timeout', DEADLINE_WORDS) },
    ended: (what, code, words, message) => {
      note(what, code, words)
      return fail(code, message)
    }
  }
}
