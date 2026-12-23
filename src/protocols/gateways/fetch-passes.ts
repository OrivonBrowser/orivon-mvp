// One verified answer from a pool of gateways: passes over the gateways that
// are not cooling, each a hedged race (race.ts), until one answer verifies,
// a limit makes the answer fatal, or the passes run out.

import { ResolutionError, SourceNotRunning } from '../resolution/records.js'
import type { SlotClaim } from '../resolution/slots.js'
import { sleepOrAbort } from '../resolution/timing.js'
import { GatewayFailure } from './gateways.js'
import type { GatewayPool } from './gateways.js'
import { plainFailure } from './plain-failure.js'
import { racePass } from './race.js'
import type { AttemptOutcome, PassResult } from './race.js'

/** A pass that met a rate limit, an unreachable gateway or a gateway's own 5xx, or in which every gateway sent nothing in time, earns another, up to this many passes in all. */
export const MAX_PASSES = 3

export interface PassDeps {
  /** The name the person knows the searched network by, for the words of a failure. */
  readonly network: string
  readonly pool: GatewayPool
  readonly hedgeDelayMs: number
  /** What the answer is of, as the pool was told when a gateway forged it (`GatewayPool.refuse`): a read that finds nobody left to answer it ends as that forgery. */
  readonly resource?: string
  /** What the read waits for a slot as; in front when absent. */
  readonly claim?: SlotClaim | undefined
}

/**
 * What a failed `askGateway` means for the race: a cancelled attempt is
 * never retried, a rate limit, an unreachable gateway or a 5xx earns
 * another pass, and a 5xx marks the gateway `unwell`. A timeout earns
 * another pass only when the caller says so (`timeoutsEarnPass`) and every
 * gateway of the pass timed out (race.ts); a source whose timeout is its answer
 * (a local node) never does, and `retryWhileWanted` waits for it instead. A refused connection
 * to a source whose pool takes that as its answer (`PoolOptions.refusalIsAnswer`) ends the
 * whole fetch at once as `SourceNotRunning`: no other pass or wait can start it. Rethrows anything
 * that is not a GatewayFailure.
 */
export function failedAttempt (error: unknown, gateway: string, unwell: Set<string>, timeoutsEarnPass = false): AttemptOutcome<never> {
  if (!(error instanceof GatewayFailure)) throw error
  if (error.outcome.kind === 'cancelled') return { kind: 'failed', retryable: false, reason: `${gateway}: cancelled` }
  if (error.refused) return { kind: 'fatal', error: new SourceNotRunning(`${gateway} refused the connection: it is not running`) }
  if (error.outcome.kind === 'server-error') unwell.add(gateway)
  else unwell.delete(gateway)
  const retryable = error.outcome.kind === 'rate-limited' || error.outcome.kind === 'unreachable' || error.outcome.kind === 'server-error'
  const timedOut = timeoutsEarnPass && error.outcome.kind === 'timeout'
  return { kind: 'failed', retryable, reason: error.message, ...(timedOut && { timedOut }) }
}

/**
 * For a source that remembers a failed lookup for a while and answers it again at once (a local node:
 * a miss, a 5xx or a timeout of its own is its answer, and asking within its memory gets the same
 * answer): how long to wait before asking again, how many more tries, and how late after the first
 * try began a retry may still start.
 */
export interface PatientRetry {
  readonly waitMs: number
  readonly maxRetries: number
  readonly startByMs: number
}

/**
 * `attempt`, and again after `retry.waitMs` each time it ends `unavailable`, while the caller still
 * wants it (`signal`), within `retry.maxRetries` and starting no retry later than `retry.startByMs`
 * after the first try began. Any other failure (a lie, an unsupported CID, a bug) ends it at once, and
 * the last failure is the one thrown, as is a source that is not running (`SourceNotRunning`): the
 * source's memory of an empty lookup is what the wait is for, and a source that is down remembers nothing.
 */
export async function retryWhileWanted<T> (attempt: () => Promise<T>, retry: PatientRetry, now: () => number, signal: AbortSignal): Promise<T> {
  const startedAt = now()
  for (let retries = 0; ; retries++) {
    try {
      return await attempt()
    } catch (error) {
      if (!(error instanceof ResolutionError) || error.failure !== 'unavailable' || error instanceof SourceNotRunning || signal.aborted) throw error
      if (retries >= retry.maxRetries || now() - startedAt + retry.waitMs > retry.startByMs) throw error
      await sleepOrAbort(retry.waitMs, signal)
      if (signal.aborted) throw error
    }
  }
}

/**
 * Throws a ResolutionError: `unverifiable` once a gateway has lied,
 * `unavailable` when none answered. `attempt` asks one gateway; it adds the
 * gateway to `unwell` when the answer was a 5xx, and removes it otherwise.
 * `what` names the answer in the error ("block bafy...", "chunk 03b8...").
 */
export async function fetchAcrossGateways<T> (
  what: string,
  deps: PassDeps,
  attempt: (gateway: string, signal: AbortSignal, unwell: Set<string>) => Promise<AttemptOutcome<T>>,
  signal: AbortSignal
): Promise<T> {
  let anyLied = false
  const reasons: string[] = []
  // Waiting out a cooldown is not one of the MAX_PASSES real attempts, but
  // it still needs its OWN bound: a signal that aborts mid-wait must end
  // this function, never spin -- sleepOrAbort returns early on abort
  // without throwing, so without this the next loop turn would just call
  // it again, see it return instantly, and spin forever making no progress.
  const MAX_COOLDOWN_WAITS = MAX_PASSES * 2

  // Gateways whose latest answer in THIS fetch was a 5xx: unwell, not
  // lacking the answer. The next pass waits for them (their cooldown is a
  // few seconds) instead of settling for the gateways that said 404.
  const unwell = new Set<string>()

  // A read from behind waits its turn at each gateway, which says nothing of how slow that gateway is: it hedges only
  // after the longest wait, so a queue does not have the same answer asked of a second source.
  const hedgeAfter = (leader: string): number => deps.claim?.behind === true ? deps.pool.route.wait(deps.hedgeDelayMs) : deps.pool.hedgeDelay(leader, deps.hedgeDelayMs)

  let pass = 0
  let cooldownWaits = 0
  while (pass < MAX_PASSES) {
    if (signal.aborted) throw new ResolutionError('unavailable', 'aborted')
    const unwellReadyAt = Math.max(0, ...deps.pool.usable().filter((g) => unwell.has(g)).map((g) => deps.pool.readyAt(g)))
    if (unwellReadyAt > deps.pool.now()) {
      await sleepOrAbort(unwellReadyAt - deps.pool.now(), signal)
      if (signal.aborted) throw new ResolutionError('unavailable', 'aborted')
    }
    const candidates = deps.pool.candidates()
    if (candidates.length === 0) {
      if (deps.pool.usable().length === 0) break
      // The gateways left all forged this very resource and sit out for it: their quarantine is not waited out to be told what the first read was told, and the read ends `unverifiable` below.
      if (deps.resource !== undefined && deps.pool.everyGatewaySitsOutFor(deps.resource)) break
      cooldownWaits++
      if (cooldownWaits > MAX_COOLDOWN_WAITS) break
      const waitMs = (deps.pool.nextReadyAt() ?? deps.pool.now()) - deps.pool.now()
      if (waitMs > 0) await sleepOrAbort(waitMs, signal)
      continue
    }

    let result: PassResult<T>
    try {
      result = await racePass(candidates, (gateway, attemptSignal) => attempt(gateway, attemptSignal, unwell), hedgeAfter, signal)
    } catch (error) {
      // racePass only ever rejects for the caller's own signal aborting
      // (its own attempts never reject: a bug there surfaces as `fatal`,
      // returned, not thrown) -- wrapped so this function's contract
      // ("throws a ResolutionError") holds regardless of what the signal's
      // own abort reason happens to be.
      throw error instanceof ResolutionError ? error : new ResolutionError('unavailable', error instanceof Error ? error.message : String(error))
    }
    if (result.kind === 'verified') {
      if (deps.resource !== undefined) deps.pool.verified(deps.resource)
      return result.value
    }
    if (result.kind === 'fatal') throw result.error
    anyLied = anyLied || result.lied
    reasons.push(...result.reasons)
    pass++
    // A lie alone earns no new pass: the liar is dropped, and every other
    // gateway in this pass has already answered.
    if (!result.retryable && unwell.size === 0) break
  }

  const dropped = deps.pool.usable().length === 0
  const forgedBefore = !dropped && !anyLied && deps.resource !== undefined && deps.pool.forgedAbout(deps.resource)
  if (forgedBefore) reasons.push('a gateway that is not asked now sent bytes that failed their hash')
  const lied = anyLied || forgedBefore
  const error = dropped
    ? new ResolutionError('unverifiable', `${what}: every gateway was dropped this session for sending bytes that failed their hash`, true)
    : new ResolutionError(lied ? 'unverifiable' : 'unavailable', `${what}: ${reasons.join('; ') || 'no gateway answered'}`, lied)
  error.plain = plainFailure(deps.network, deps.pool.sources(), reasons, lied || dropped ? what : undefined)
  throw error
}
