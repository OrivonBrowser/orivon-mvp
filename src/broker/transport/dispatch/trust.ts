// trust.websiteScore and trust.mark, split out of ../ipc.ts's dispatch() switch under code-guidelines.md Rule 2 -- see ./id.ts's
// header for the seam this and its siblings share.

import { fail } from '../../errors.js'
import type { Broker } from '../../broker-contracts.js'
import type { CallWay } from '../../route/provider.js'
import { isTrustMarkParams, isTrustWebsiteScoreParams } from '../ipc-validation.js'
import type { ControlMethod, TrustCtx } from '../ipc-validation.js'

/** The `trust.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type TrustControlMethod = Extract<ControlMethod, `trust.${string}`>

/** The standard whose function a site reads when it asks for a score or a mark: the person's switch on it (Settings > Integrations > Standards) stops both. */
const SCORE_CODE = 'WEB3_SCORE_0_1'

/**
 * What a site needs to read a score: the `trust.score` grant, else `denied`, and Web3 Score's standard on. The switch is read second and through the use
 * capability's one read of it, so only a site that holds the grant is told why it waits (`unavailable`) and any other still gets the denial it always had.
 */
function requireScoreServed (broker: Broker, origin: string): void {
  broker.trust.requireScoreGrant(origin)
  broker.use.requireStandardOn(SCORE_CODE)
}

/**
 * Runs the lookup for a site that may read it, and withholds its answer when the person switched the standard off while it ran, `denied` as a call of
 * a code in flight is refused when its grant is taken: nothing the lookup learned reaches a site the switch has stopped.
 */
async function serve<T> (broker: Broker, origin: string, lookup: () => Promise<T>): Promise<T> {
  requireScoreServed(broker, origin)
  const answer = await lookup()
  if (broker.use.standardOff(SCORE_CODE)) throw fail('denied', 'this code is not granted to this caller')
  return answer
}

/**
 * The grant and the switch are checked here, in the broker, before the lookup runs: an app that never held `trust.score` learns
 * nothing from the call, not even whether a provider is chosen or the standard is on. The lookup is read from `ctx` on every call (see
 * `TrustCtx`), and a context without one is a wiring fault, never an answer.
 */
export async function dispatchTrust (
  broker: Broker,
  origin: string,
  method: TrustControlMethod,
  payload: unknown,
  ctx: TrustCtx | undefined,
  way?: CallWay
): Promise<unknown> {
  switch (method) {
    case 'trust.websiteScore': {
      if (!isTrustWebsiteScoreParams(payload)) throw fail('invalid', 'trust.websiteScore requires { address: string }')
      const lookup = ctx?.websiteScore
      return await serve(broker, origin, async () => {
        if (lookup === undefined) throw fail('internal', 'websiteScore is not available -- the shell has not wired the score lookup')
        return await lookup(origin, payload.address, way)
      })
    }
    case 'trust.mark': {
      if (!isTrustMarkParams(payload)) throw fail('invalid', 'trust.mark requires { of: string }')
      const lookup = ctx?.websiteMark
      return await serve(broker, origin, async () => {
        if (lookup === undefined) throw fail('internal', 'mark is not available -- the shell has not wired the score lookup')
        return await lookup(origin, payload.of, way)
      })
    }
    default: {
      // Exhaustiveness check, same reasoning and shape as ./secrets.ts's own.
      const unrouted: never = method
      throw fail('internal', `unrouted trust control method: ${unrouted as string}`)
    }
  }
}
