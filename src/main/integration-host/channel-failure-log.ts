// What the browser writes to its debugging log of the calls of one integration that failed. The asker of a call is told `unavailable` and nothing more, so these lines are where
// the developer of the integration reads why: the grant that was not held, the deadline the browser enforced and, for a folder the developer loaded for testing, outside a private window, the words the function gave.
import { fail } from '../../broker/errors.js'
import { integrationOfHost } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { OrivonErrorCode } from '../../contracts/index.js'
import { MAX_FAILURE_DETAIL, failureDetailOf } from '../../integrations/host-protocol.js'
import { isUnpackedHost } from '../../integrations/unpacked-origin.js'
import type { HostLogSink } from './channel-types.js'
import { failureOf } from './channel-streams.js'
import { createHostConsoleLimit } from './host-console.js'

/** What the log says of a call the browser's deadline ended. */
export const DEADLINE_WORDS = 'the integration did not answer before the call\'s deadline'
/** What the log says of a call whose deadline came while it waited for the document to provide the code, before the host had connected: the host's start took the call's time. */
export const STARTING_WORDS = 'the call\'s deadline came while the integration\'s host was still starting'
/** What the log says of a call that carried a stamp the browser retired while the call waited, and was not posted. */
export const RETIRED_WORDS = 'the site space the call served was retired before it was posted to the integration'
/** What the log says of the same call after the host connected: the document had not called `provide` for the code yet. */
export const NOT_YET_PROVIDED_WORDS = 'the call\'s deadline came before the integration\'s document called provide for this code'
/** A call the router gives up on at its deadline reaches the channel as an abandoned one a few milliseconds either side of `deadlineAt`; one abandoned this near it was ended by the deadline. */
const DEADLINE_SLACK_MS = 50

/**
 * Whether `principal` is an integration served from a folder the person loaded for testing (Settings > Developer), or the host that tests an install or an update of one (a first Load and a Reload both go through the check): its developer is the one
 * who reads the log, and the one place the integration's own text is wanted in it (a private session's lines hold none: callers add that). The host must be exactly the one such a folder is served at, over https, which no site can be at.
 */
export function isLoadedForTesting (principal: Principal): boolean {
  const hosted = integrationOfHost(principal)
  if (hosted === null) return false
  try {
    const origin = new URL(hosted.origin)
    return origin.protocol === 'https:' && isUnpackedHost(origin.hostname)
  } catch {
    return false
  }
}

/** What a host was doing when a call's wait for its document's `provide` ended: still starting (not connected), connected and without the code, or holding the code without the function asked for. */
export type ProvideState = 'starting' | 'silent' | 'holds-the-code'

export interface FailureLog {
  /** One line about a call that failed: who, which call, the code it ended with and, when there are any, the browser's own words for it. */
  readonly note: (what: string, code: OrivonErrorCode, words: string | undefined) => void
  /** The same line for a call the integration's document answered with a failure, whose `detail` is the integration's own text: the line carries it for a folder loaded for testing, outside a private session, and for no other integration. */
  readonly replied: (what: string, code: OrivonErrorCode, detail: string | undefined) => void
  /** Writes the line for a call the browser refused by throwing `error`, with its words cut to one line, and returns the failure the asker is answered with. A `closed` one, whose asker left, writes nothing. */
  readonly refused: (what: string, error: unknown) => ReturnType<typeof failureOf>
  /** Returns the answer to a `use` of `code`, and writes a line when it is null: whether a provider answers the code (so the person's grant is what is missing) or nothing does. */
  readonly useAnswered: <T>(code: string, provided: boolean, spec: T | null) => T | null
  /** A call that was withdrawn: said as a timeout when it was withdrawn at its deadline, which is how the router ends a call the document left unanswered, and nothing when its asker left. */
  readonly withdrawn: (what: string, deadlineAt: number) => void
  /** Writes the line for a failure the browser ruled itself and returns the error that ends the call with `message`. */
  readonly ended: (what: string, code: OrivonErrorCode, words: string, message: string) => Error
  /**
   * The failure of a call whose wait for the document's `provide` ended with the function not provided, said as what ended the wait and as its asker is told it: a timeout when the call's deadline came
   * (the router tells the asker `timeout` at that moment), nothing when the asker had left before it, and `unavailable` when the document let the window of a young host pass, or provided the code
   * without the function. `state` says what the host was doing: not connected yet, connected and silent, or holding the code.
   */
  readonly notProvided: (what: string, call: { readonly deadlineAt: number, readonly signal: AbortSignal }, state: ProvideState) => Error
}

/**
 * A log for `principal`'s calls. The integration's own text reaches it for a folder loaded for testing only, and not in a private session, where a folder's lines are as an installed integration's: what a resolver refuses with may hold the name the person looked up. A document that fails in a loop costs twenty lines a minute, as a page that writes to its console does; the line is long enough for the words of a failure and what names the call. Without `write` nothing is written.
 * `installCheck` is a host an install tests the integration with: the vectors that expect a refusal are the check working, so what its functions refuse is written as ordinary news, in a budget of its own, and says it is the install's check.
 */
export function createFailureLog (principal: Principal, write: HostLogSink | undefined, now: () => number, installCheck = false, privateSession = false): FailureLog {
  const limit = { messageLimit: MAX_FAILURE_DETAIL + 512 }
  const say = createHostConsoleLimit((text) => { write?.(text) }, now, { ...limit, leftOut: `more lines about the calls of ${principal} are left out until the minute ends` })
  const sayCheck = createHostConsoleLimit((text) => { write?.(text, 'log') }, now, { ...limit, leftOut: `more lines about the install's check of ${principal} are left out until the minute ends` })
  const words = (what: string, verb: string, code: OrivonErrorCode, said: string | undefined): string => `${what} ${verb} (${code})${said === undefined ? '' : `: ${said}`}`
  const note: FailureLog['note'] = (what, code, said) => { say(`[integration-host] ${principal} ${words(what, 'failed', code, said)}`) }
  const ownText = !privateSession && isLoadedForTesting(principal)
  const ended: FailureLog['ended'] = (what, code, said, message) => {
    note(what, code, said)
    return fail(code, message)
  }
  return {
    note,
    replied: (what, code, detail) => {
      if (installCheck) sayCheck(`[integration-host] ${principal} (install check) ${words(what, 'refused', code, ownText ? detail : undefined)}`)
      else note(what, code, ownText ? detail : undefined)
    },
    refused: (what, error) => {
      const failure = failureOf(error)
      if (failure.code !== 'closed') note(what, failure.code, failureDetailOf(error instanceof Error ? error.message : undefined))
      return failure
    },
    // Nothing but a `null` says no: the integration is told neither why nor whether it was the person's answer.
    useAnswered: (code, provided, spec) => {
      if (spec === null) say(`[integration-host] ${principal} use(${code}) -> null: ${provided ? 'not granted' : 'unavailable, nothing answers this code'}`)
      return spec
    },
    withdrawn: (what, deadlineAt) => { if (now() + DEADLINE_SLACK_MS >= deadlineAt) note(what, 'timeout', DEADLINE_WORDS) },
    ended,
    notProvided: (what, call, state) => {
      if (state !== 'holds-the-code' && now() + DEADLINE_SLACK_MS >= call.deadlineAt) return ended(what, 'timeout', state === 'silent' ? NOT_YET_PROVIDED_WORDS : STARTING_WORDS, 'the call took too long')
      if (call.signal.aborted) return fail('closed', 'the call is no longer wanted')
      return ended(what, 'unavailable', 'the integration has not provided this code: its document did not call provide for it', 'the integration has not provided this code')
    }
  }
}
