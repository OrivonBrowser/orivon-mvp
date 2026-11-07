// The words a call is refused with, and the one error shape it throws. A refusal of what the caller may not ask is `invalid`, the same whatever the
// reason, so a caller learns nothing about folders and feeds that are not its own; a refusal for a reason the person can mend is `unavailable`, in
// words that say what to do.

import { fail } from '../../broker/errors.js'
import type { OrivonError } from '../../contracts/index.js'
import type { PostFailure } from './node-api.js'

export const REFUSED = 'the request was refused'
export const TO_SETTINGS = 'Open Settings, Swarm storage'

export function refused (): never {
  throw fail('invalid', REFUSED)
}

export function unavailable (words: string): never {
  throw fail('unavailable', words)
}

const UNKNOWN_FAILURE = 'Orivon could not do that just now. Try again in a moment.'

/** The error a call ends with: one already built here or by the broker stays, anything else (a host that rejected) is `unavailable`. */
export function asOrivonError (error: unknown): OrivonError {
  const code = (error as { code?: unknown } | null)?.code
  if (typeof code === 'string' && error instanceof Error) return error as unknown as OrivonError
  return fail('unavailable', UNKNOWN_FAILURE)
}

/** What a failed feed post means to the person, in words that say what to do. */
export function feedFailedWords (because: PostFailure): string {
  switch (because) {
    case 'refused': return `The node refused the update: the storage cannot take it. ${TO_SETTINGS} to see the batch.`
    case 'too-big': return 'The node could not take the update.'
    case 'no-peer': return 'No peer took the update in time. Nothing was lost: try again in a while.'
    case 'ceiling': return 'The update did not finish in the time a call is given. Try again in a while; it carries on from where the feed ends.'
    case 'unreachable': return `Orivon's Swarm node did not answer. Check Settings, Swarm storage, then try again.`
  }
}
