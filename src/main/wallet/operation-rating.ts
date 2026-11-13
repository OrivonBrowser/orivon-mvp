// The score the confirmation shows for what a request does. A request that calls a contract shows that contract's score. A
// request that gives an address power over the person's assets (an approval, an operator, a permit) shows the lower of the
// token's score and that address's, and reads "not rated" when either has none: a well-rated token must not lend its
// level to a spender nobody has judged, and a well-rated spender must not lend its level to a contract nobody has judged.
import type { ProviderFunctions } from '../../trust/operation-explain.js'
import { NOT_RATED } from '../../trust/operation-mix.js'
import type { CodeNote, OperationMix, OperationNamed } from '../../trust/operation-mix.js'
import type { MixProvider } from '../../trust/score-mix.js'
import type { OperationTarget } from '../../trust/operation-subject.js'
import { isScoreLevel } from '../../trust/website-level.js'
import type { Screening } from '../../wallet/policy/sign-screening.js'
import type { OperationScore } from '../shell/confirm-sheet/confirm-spec.js'

export type ScoreOf = (target: OperationTarget, origin?: string) => Promise<OperationMix>

function shownOf (mix: OperationMix): OperationScore {
  if (mix.shown === null || !isScoreLevel(mix.shown.level)) return 'not rated'
  return { level: mix.shown.level, provider: mix.shown.by }
}

/** The score of a request and what the providers that were asked say of the call, from the same lookups. */
export interface Rating {
  readonly score: OperationScore
  /** What the providers explain of the contract a request calls, when it gives no address power over the person's assets. */
  readonly functions: readonly ProviderFunctions[]
  /** Every provider that was asked about the contract a request calls, in the person's order, whatever it said and with the name calls it confirms (`confirmedBy`); none for a request that gives an address power. */
  readonly providers: readonly MixProvider[]
  /** What the first provider that judged the address that gains power calls it. */
  readonly spender: OperationNamed | null
  /** How the lookup by the contract's code figured, when it did (`OperationMix.code`). */
  readonly code?: CodeNote
}

export async function rateOperationFully (screening: Pick<Screening, 'contract' | 'power'>, scoreOf: ScoreOf, origin?: string): Promise<Rating> {
  const { contract, power } = screening
  if (power === undefined) {
    if (contract === undefined) return { score: 'not rated', functions: [], providers: [], spender: null }
    const mix = await scoreOf(contract, origin)
    return { score: shownOf(mix), functions: mix.functions, providers: mix.providers, spender: null, ...(mix.code === undefined ? {} : { code: mix.code }) }
  }
  const [spender, token] = await Promise.all([scoreOf(power, origin), contract === undefined ? NOT_RATED : scoreOf(contract, origin)])
  const named = spender.named
  if (spender.shown === null || (contract !== undefined && token.shown === null)) return { score: 'not rated', functions: [], providers: [], spender: named }
  return { score: shownOf(token.shown !== null && token.shown.level < spender.shown.level ? token : spender), functions: [], providers: [], spender: named }
}

export async function rateOperation (screening: Pick<Screening, 'contract' | 'power'>, scoreOf: ScoreOf, origin?: string): Promise<OperationScore> {
  return (await rateOperationFully(screening, scoreOf, origin)).score
}
