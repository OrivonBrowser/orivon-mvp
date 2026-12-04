// The words an integration gave for a failure of its own call, kept beside the error that ends the call, never in it: the adapter that asks the channel reads them and decides
// whether the asker may. Nothing here judges the text; the provider that asks the channel bounds it and puts it under the integration's name (`../standards/integration-provider.ts`). Plain TypeScript.
import type { OrivonErrorCode } from '../../contracts/index.js'
import { failedWith } from './channel-streams.js'

const said = new WeakMap<object, string>()
const pageLimits = new WeakSet<object>()

/** The error that ends a call because the integration reported a failure (`failedWith`), carrying the words it gave when the failure is `unavailable`, the only one a page reads words for, and marking a `limit` as the function's own. */
export function reportedFailure (message: { readonly code: OrivonErrorCode, readonly refused?: true, readonly words?: string }): Error {
  const error = failedWith(message)
  if (message.words !== undefined && message.code === 'unavailable' && message.refused !== true) said.set(error, message.words)
  if (message.code === 'limit') pageLimits.add(error)
  return error
}

/** Whether the integration's own function said the request is too large (`limit`), as opposed to the browser's own limit on the channel, which the router walks past. */
export function isPageLimit (error: unknown): boolean {
  return typeof error === 'object' && error !== null && pageLimits.has(error)
}

/** The words the integration gave for the failure `error` ended its call with, or undefined. */
export function reportedWords (error: unknown): string | undefined {
  return typeof error === 'object' && error !== null ? said.get(error) : undefined
}

const notSent = new WeakSet<object>()

/** Marks `error` as the browser's refusal of a call before it was posted to the document: no function of the document ran, so no write left. */
export function unsent<T extends Error> (error: T): T {
  notSent.add(error)
  return error
}

/** Whether `error` ended a call the browser never posted to the document (`unsent`). */
export function wasUnsent (error: unknown): boolean {
  return typeof error === 'object' && error !== null && notSent.has(error)
}
