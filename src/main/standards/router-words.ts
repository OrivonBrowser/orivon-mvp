// The one wording the router gives each code of a failure it makes itself, so that what a page reads never names the provider that failed.
import { fail } from '../../broker/errors.js'
import type { OrivonErrorCode } from '../../contracts/index.js'

/** One wording per code, so that what a page reads never names the provider that failed. */
const WORDS: Readonly<Record<string, string>> = {
  unavailable: 'no provider can answer this call now',
  timeout: 'the call took too long',
  denied: 'this call is not allowed',
  limit: 'too many calls',
  invalid: 'the answer does not have the declared shape',
  closed: 'the call is no longer wanted'
}

export const wordsFor = (code: OrivonErrorCode): string => WORDS[code] ?? WORDS.unavailable as string

/** The failure of a call its asker no longer wants: `denied` when the person refused it, else `closed`. */
export function abandonedAs (abandoned: AbortSignal): Error {
  const kind = (abandoned.reason as { code?: unknown } | undefined)?.code === 'denied' ? 'denied' : 'closed'
  return fail(kind, wordsFor(kind))
}
