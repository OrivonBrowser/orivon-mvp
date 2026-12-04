// The words an integration gave for a failure of its own call, kept beside the error that ends the call, never in it: the adapter that asks the channel reads them and decides
// whether the asker may. Nothing here judges the text; `page-words.ts` holds the sentences a page may be told. Plain TypeScript.
import { fail } from '../../broker/errors.js'
import type { OrivonErrorCode } from '../../contracts/index.js'

const said = new WeakMap<object, string>()

/** The error that ends a call because the integration reported a failure of `code`, carrying the words it gave when the failure is `unavailable`, the only one a page reads words for. */
export function reportedFailure (code: OrivonErrorCode, words: string | undefined): Error {
  const error = fail(code, 'the integration reported a failure')
  if (words !== undefined && code === 'unavailable') said.set(error, words)
  return error
}

/** The words the integration gave for the failure `error` ended its call with, or undefined. */
export function reportedWords (error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? said.get(error) : undefined
}
