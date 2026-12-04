// The words a provider gave for an `unavailable` failure of its own, which the router tells the asker in place of its one wording of the code. The words are kept beside the
// error, never in its message, so an error that merely carries a sentence says nothing: only a provider that made its error with `failedSaying` does. A provider the browser ships
// says its own constants; an installed integration's words are bounded and put under its name where its provider is made (`integration-provider.ts`). The router judges no text.
import { fail } from '../../broker/errors.js'
import type { OrivonError } from '../../contracts/index.js'

const said = new WeakMap<object, string>()

/** The `unavailable` error whose words the router tells the asker as they are. */
export function failedSaying (words: string): OrivonError {
  const error = fail('unavailable', words)
  said.set(error, words)
  return error
}

/** The words `error` was made to say by `failedSaying`, or undefined for any other value. */
export function wordsSaid (error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? said.get(error) : undefined
}
