// How a call the announcer stops ends: the error of the errors contract it throws, with the outcome the report counts it as, and what a failed reply of the
// node's host is told to the caller as.

import { fail } from '../../broker/errors.js'
import type { OrivonError } from '../../contracts/index.js'
import type { CodeFailure } from '../../protocols/verifier-host/protocol.js'
import type { ThrownOutcome } from './stats.js'

/** How each error `stop` throws is counted, when it is not just its code. */
const counted = new WeakMap<object, ThrownOutcome>()

export function stop (outcome: ThrownOutcome, code: OrivonError['code'], message: string): never {
  const error = fail(code, message)
  counted.set(error, outcome)
  throw error
}

/** What the announcer says of a call it stopped because the person switched announcing off. A page is told only `unavailable`: the router fixes an error's words by its code. */
export const PAUSED_WORDS = 'announcing is switched off: turn on Keep published sites announced in Settings, under Web3'

export const refused = (): never => stop('invalid', 'invalid', 'the request was refused')
export const stopped = (): never => stop('stopped', 'unavailable', 'the call ended before anything was announced')

/** How a thrown error ends the call in the report. */
export function outcomeOf (error: unknown): ThrownOutcome {
  const tagged = typeof error === 'object' && error !== null ? counted.get(error) : undefined
  if (tagged !== undefined) return tagged
  const code = (error as { code?: unknown } | null)?.code
  return code === 'invalid' || code === 'limit' ? code : 'unavailable'
}

/** What a failed reply of the host means to the caller: a folder or key it does not hold is as unknown as one never imported. */
export function failedWith (failure: CodeFailure): never {
  if (failure === 'refused' || failure === 'not-found') return refused()
  if (failure === 'limit') return stop('limit', 'limit', 'the answer is over the limit')
  return stop('unavailable', 'unavailable', 'no provider can answer this call now')
}
