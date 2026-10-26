// WEB3_SCORE_0_1 answered by the Web3 Score provider the person chose, through the same lookup `orivon.trust.websiteScore`
// uses, so a page asking by code and a page asking by trust read one answer.

import type { PageScoreLookup } from '../../browsing/page-score-lookup.js'
import type { CodeProvider } from '../standard-router.js'
import { servedBy, type BuiltinEnvironment } from './environment.js'
import { fail } from '../../../broker/errors.js'

export const WEB3_SCORE_PROVIDER_ID = 'builtin-web3-score'
/** The module bounds the provider's name; a provider that names itself by a long address is cut. */
const MAX_NAME = 200

export function createWeb3ScoreProvider (lookup: PageScoreLookup, env: BuiltinEnvironment): CodeProvider {
  return {
    id: WEB3_SCORE_PROVIDER_ID,
    name: 'Your Web3 Score provider',
    where: 'the provider you chose',
    codes: ['WEB3_SCORE_0_1'],
    async call (_code, fn, args, context) {
      if (fn !== 'websiteScore') throw fail('unavailable', 'no provider can answer this call now')
      const { caller } = servedBy(env, context)
      const score = await lookup.websiteScore(caller, args[0] as string)
      return { provider: score.provider === null ? null : score.provider.slice(0, MAX_NAME), level: score.level }
    }
  }
}
