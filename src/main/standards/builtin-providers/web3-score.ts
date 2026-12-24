// WEB3_SCORE_0_1 answered by the Web3 Score providers you have on, through the same lookup `orivon.trust.websiteScore`
// uses, so a page asking by code and a page asking by trust read one answer.

import type { PageScoreLookup } from '../../browsing/page-score-lookup.js'
import type { CodeProvider } from '../standard-router.js'
import { routeOriginOf, servedBy, type BuiltinEnvironment } from './environment.js'
import { fail } from '../../../broker/errors.js'
import { wayOfRead } from '../../route/read-way.js'

export const WEB3_SCORE_PROVIDER_ID = 'builtin-web3-score'
/** The module bounds the provider's name; a provider that names itself by a long address is cut. */
const MAX_NAME = 200

export function createWeb3ScoreProvider (lookup: PageScoreLookup, env: BuiltinEnvironment): CodeProvider {
  return {
    id: WEB3_SCORE_PROVIDER_ID,
    name: 'Your Web3 Score provider',
    where: 'the Web3 Score providers you have on',
    codes: ['WEB3_SCORE_0_1'],
    // The lookup goes by the tunnel the call serves, or reads nothing.
    servesTunnel: true,
    async call (_code, fn, args, context) {
      if (fn !== 'websiteScore') throw fail('unavailable', 'no provider can answer this call now')
      const parties = servedBy(env, context)
      // The lookup keys its caches, its limit and its route by origin: a read an integration makes inside a call follows the route of the party the call serves.
      const asker = routeOriginOf(parties) ?? parties.caller
      // By the tunnel the chain serves, else as the page that began it leaves: a page that is in no tunnel says so.
      const way = parties.tunnel ?? (parties.sender === undefined ? wayOfRead(asker) : env.wayOfPage?.(parties.sender))
      const score = await lookup.websiteScore(asker, args[0] as string, way)
      return { provider: score.provider === null ? null : score.provider.slice(0, MAX_NAME), level: score.level }
    }
  }
}
