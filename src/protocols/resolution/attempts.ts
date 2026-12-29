// What a failed attempt of one row or resolver says, and the one error a load ends in when every attempt failed.

import { rowNameOf } from './load-order.js'
import type { InstalledRows } from './load-order.js'
import { NoIntegrationNow, ResolutionError, mostSpecificFailure } from './records.js'
import type { ResolutionFailure } from './records.js'

export interface Attempt {
  readonly provider: string
  readonly failure: ResolutionFailure
  readonly message: string
  readonly sourceFault: boolean
  /** The walk's pointer key of the record the attempt was for; absent for a resolver's. */
  readonly key?: string
  /** The row answered that no integration is on for its scheme. */
  readonly noIntegration?: NoIntegrationNow
  readonly retryInMs?: number
  readonly lasting?: true
}

export function attemptOf (provider: string, error: unknown): Attempt {
  if (error instanceof ResolutionError) return { provider, failure: error.failure, message: error.message, sourceFault: error.sourceFault, ...(error.retryInMs !== undefined && { retryInMs: error.retryInMs }), ...(error instanceof NoIntegrationNow && { noIntegration: error }), ...(error.lasting === true && { lasting: true }) }
  // A bug is not an answer: it must never look like one, nor like a proven absence.
  return { provider, failure: 'unavailable', message: error instanceof Error ? error.message : String(error), sourceFault: false }
}

export function exhausted (what: string, attempts: readonly Attempt[], installed?: InstalledRows, said?: string): ResolutionError {
  const reasons = attempts.map((a) => `${rowNameOf(a.provider, installed)}: ${a.message}`).join('; ')
  // Every row that was asked said no integration is on for what it reads: the person is told that, and not that the address could not be loaded.
  const idle = attempts.find((a) => a.noIntegration !== undefined)?.noIntegration
  if (idle !== undefined && attempts.every((a) => a.noIntegration !== undefined)) return idle
  const failure = mostSpecificFailure(attempts.map((a) => a.failure))
  // A source fault is kept only when every unverifiable attempt was one.
  const sourceFault = failure === 'unverifiable' && attempts.filter((a) => a.failure === 'unverifiable').every((a) => a.sourceFault)
  // The page says one failure, so it is that failure's own wait that says when to try again.
  const worst = attempts.find((a) => a.failure === failure)
  const error = new ResolutionError(failure, `${what} (${reasons})`, sourceFault, failure === 'not-found' ? said : undefined, worst?.retryInMs)
  if (worst?.lasting === true) error.lasting = true
  return error
}
