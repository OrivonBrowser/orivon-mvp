// The score the confirmation shows for what a request does. A request that calls a contract shows that contract's score. A
// request that gives an address power over the person's assets (an approval, an operator, a permit) shows the lower of the
// token's score and that address's, and reads "not rated" when either has none: a well-rated token must not lend its
// level to a spender nobody has judged, and a well-rated spender must not lend its level to a contract nobody has judged.
import { NOT_RATED } from '../../trust/operation-mix.js'
import type { OperationMix } from '../../trust/operation-mix.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import { isScoreLevel } from '../../trust/website-level.js'
import type { Screening } from '../../wallet/policy/sign-screening.js'
import type { OperationScore } from '../shell/confirm-sheet/confirm-spec.js'

export type ScoreOf = (target: OperationTarget, origin?: string) => Promise<OperationMix>

function shownOf (mix: OperationMix): OperationScore {
  if (mix.shown === null || !isScoreLevel(mix.shown.level)) return 'not rated'
  return { level: mix.shown.level, provider: mix.shown.by }
}

export async function rateOperation (screening: Pick<Screening, 'contract' | 'power'>, scoreOf: ScoreOf, origin?: string): Promise<OperationScore> {
  const { contract, power } = screening
  if (power === undefined) return contract === undefined ? 'not rated' : shownOf(await scoreOf(contract, origin))
  const [spender, token] = await Promise.all([scoreOf(power, origin), contract === undefined ? NOT_RATED : scoreOf(contract, origin)])
  if (spender.shown === null || (contract !== undefined && token.shown === null)) return 'not rated'
  return shownOf(token.shown !== null && token.shown.level < spender.shown.level ? token : spender)
}
