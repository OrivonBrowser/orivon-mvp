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

/**
 * The rating of the subjects a Crypto named, under the rule above for any number of them: the lowest level is shown, and one with no level leaves the request "not rated". A
 * provider's words and voices are taken only for a request whose one subject is the contract it calls, and the spender's name from the first subject that gains power.
 */
export async function rateSubjects (subjects: readonly { readonly role: 'contract' | 'power', readonly id: string }[], scoreSubject: (id: string) => Promise<OperationMix>): Promise<Rating> {
  const none: Rating = { score: 'not rated', functions: [], providers: [], spender: null }
  if (subjects.length === 0) return none
  const mixes = await Promise.all(subjects.map(async (subject) => await scoreSubject(subject.id)))
  const [only] = mixes
  if (only !== undefined && subjects.length === 1 && subjects[0]?.role === 'contract') return { score: shownOf(only), functions: only.functions, providers: only.providers, spender: null, ...(only.code === undefined ? {} : { code: only.code }) }
  const spender = mixes[subjects.findIndex((subject) => subject.role === 'power')]?.named ?? null
  if (mixes.some((mix) => mix.shown === null)) return { ...none, spender }
  const lowest = mixes.reduce((low, mix) => (mix.shown?.level ?? 0) < (low.shown?.level ?? 0) ? mix : low)
  return { ...none, score: shownOf(lowest), spender }
}

export async function rateOperation (screening: Pick<Screening, 'contract' | 'power'>, scoreOf: ScoreOf, origin?: string): Promise<OperationScore> {
  return (await rateOperationFully(screening, scoreOf, origin)).score
}
