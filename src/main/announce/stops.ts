// How a call of the announcer ends without an answer, and how the report counts it: the errors it throws, each tagged with the outcome the report keeps for it.

import { fail } from '../../broker/errors.js'
import { failedSaying } from '../standards/failure-words.js'
import type { OrivonError } from '../../contracts/index.js'
import { keepWordsOf } from '../../protocols/verifier-host/keep-words.js'
import type { CodeFailure } from '../../protocols/verifier-host/protocol.js'
import type { ThrownOutcome } from './stats.js'

/** How each error this file throws is counted, when it is not just its code. */
const counted = new WeakMap<object, ThrownOutcome>()

export function stop (outcome: ThrownOutcome, code: OrivonError['code'], message: string): never {
  const error = fail(code, message)
  counted.set(error, outcome)
  throw error
}

/** An `unavailable` that says `words`, one of the closed sentences of `keep-words.ts`, to the asker. */
export function stopSaying (outcome: ThrownOutcome, words: string): never {
  const error = failedSaying(words)
  counted.set(error, outcome)
  throw error
}

export const refused = (): never => stop('invalid', 'invalid', 'the request was refused')
export const stopped = (): never => stop('stopped', 'unavailable', 'the call ended before anything was announced')

/** How a thrown error ends the call in the report. */
export function outcomeOf (error: unknown): ThrownOutcome {
  const tagged = typeof error === 'object' && error !== null ? counted.get(error) : undefined
  if (tagged !== undefined) return tagged
  const code = (error as { code?: unknown } | null)?.code
  return code === 'invalid' || code === 'limit' ? code : 'unavailable'
}

/**
 * What a failed reply of the host means to the caller: a folder or key it does not hold is as unknown as one never imported, and an `unavailable` says
 * the host's reason only when it is one of the closed words of `keep-words.ts`, so a page can say why the node cannot answer.
 */
export function failedWith (failure: CodeFailure, reason?: string): never {
  if (failure === 'refused' || failure === 'not-found') return refused()
  if (failure === 'limit') return stop('limit', 'limit', 'the answer is over the limit')
  const words = reason === undefined ? undefined : keepWordsOf(reason)
  return words === undefined ? stop('unavailable', 'unavailable', 'no provider can answer this call now') : stopSaying('unavailable', words)
}
