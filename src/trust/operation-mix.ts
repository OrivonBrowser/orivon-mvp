// What several Web3 Score providers say together of one operation, given their verdicts on its contract in the person's
// order. The pages mix by one voice; an operation is judged by the weakest of them, because a confirmation that reads
// better than a provider's word would let a signature through on a level that provider disputes
// (docs/architecture/web3-score-provider.md section Operation scores). Pure: asking is ../main/browsing/operation-score.ts's job.
import type { ProviderFunctions } from './operation-explain.js'
import { providerRow } from './score-mix.js'
import type { MixProvider } from './score-mix.js'
import type { ProviderVerdict } from './score-provider.js'

/** The level a confirmation shows for the operation, and whose it is. */
export interface OperationShown {
  readonly level: number
  /** Whether the providers at this level say the operation keeps what it handles private. */
  readonly privacy: boolean
  readonly by: string
}

/** What the first provider in the person's order that judged the contract calls it: the `name` of its evaluation, which the provider chose. */
export interface OperationNamed {
  readonly name: string
  readonly by: string
}

/** Why no `evmcode` identifier was read for a contract, in the fixed words the log carries (never an address or a hash). */
export type NoCodeId = 'not-proven' | 'no-code' | 'slot-not-address' | 'timeout'

/** The result of reading a contract's copy identifier: the identifier, or why there is none. */
export type CopyRead =
  | { readonly kind: 'read', readonly id: string }
  | { readonly kind: 'none', readonly why: NoCodeId }

/** How the lookup by a copy's code figured in an operation's score: it found an entry, or it wanted an identifier and had none. */
export type CodeNote = 'by-code' | NoCodeId

export interface OperationMix {
  /** The lowest level any provider gave, the first in the order when two tie; `null` (read "not rated") when none judged it. */
  readonly shown: OperationShown | null
  /** The providers that judged the operation at a higher level than the one shown. */
  readonly disagreeing: readonly { readonly by: string, readonly level: number }[]
  /** Every provider that was asked, in the person's order, whatever it said, each with the name calls it confirms. */
  readonly providers: readonly MixProvider[]
  /** The functions each provider that judged the contract explains, in the person's order; a provider that lists none is left out. */
  readonly functions: readonly ProviderFunctions[]
  /** The name the first provider that judged the contract gives it; `null` when none did. */
  readonly named: OperationNamed | null
  /** `by-code` when a level or the words came from an `evmcode` entry; else why a provider that had no entry for the address could not be asked for the code. Absent when the address answered every provider. */
  readonly code?: CodeNote
}

/** Why no declaration of a name call is read: one provider is still being asked, one gave no word, or a provider that judged does not list its hash (or no provider is on). */
export type NameCallDormant = 'pending' | 'some-silent' | 'unconfirmed'

export type NameCallConfirmation =
  /** Every provider the person uses judged the contract and lists the hash: their names, in the person's order. */
  | { readonly kind: 'confirmed', readonly by: readonly string[] }
  | { readonly kind: 'dormant', readonly why: NameCallDormant }

/**
 * Whether the providers confirm the declaration whose hash is `hash`: each must have answered with an evaluation that lists it, and one
 * that did not, or has not yet, leaves it unread. A provider that judged and does not list it settles the matter, so it is the reason
 * before one still being asked: asking longer would not change it. `providers` is `OperationMix.providers`, the set `riskOfCall` reads.
 */
export function confirmedBy (hash: string, providers: readonly MixProvider[]): NameCallConfirmation {
  const lists = (provider: MixProvider): boolean => provider.nameCalls?.includes(hash) === true
  const judged = (provider: MixProvider): boolean => typeof provider.says === 'object'
  if (providers.length === 0 || providers.some((provider) => judged(provider) && !lists(provider))) return { kind: 'dormant', why: 'unconfirmed' }
  if (providers.some((provider) => provider.says === 'asking')) return { kind: 'dormant', why: 'pending' }
  if (providers.some((provider) => !judged(provider))) return { kind: 'dormant', why: 'some-silent' }
  return { kind: 'confirmed', by: providers.map((provider) => provider.name) }
}

/** What an operation has when it could not be asked about or no provider is on. */
export const NOT_RATED: OperationMix = { shown: null, disagreeing: [], providers: [], functions: [], named: null }

type Judged = Extract<ProviderVerdict, { status: 'judged' }>

const isJudged = (verdict: ProviderVerdict): verdict is Judged => verdict.status === 'judged'

/** `names` are the registry's names of the providers, in the order of `ordered`; a provider that did not answer has no name of its own. */
export function mixOperation (ordered: readonly ProviderVerdict[], names: readonly string[] = []): OperationMix {
  const judged = ordered.filter(isJudged)
  const lowest = judged.reduce<Judged | undefined>((low, next) => low === undefined || next.evaluation.trustlessity.level < low.evaluation.trustlessity.level ? next : low, undefined)
  const providers = ordered.flatMap((verdict, index) => providerRow(verdict, index, names) ?? [])
  const functions = judged.flatMap((verdict) => verdict.evaluation.functions === undefined ? [] : [{ by: verdict.provider.name, functions: verdict.evaluation.functions }])
  const [first] = judged
  const named = first === undefined ? null : { name: first.evaluation.name, by: first.provider.name }
  if (lowest === undefined) return { ...NOT_RATED, providers }
  const level = lowest.evaluation.trustlessity.level
  return {
    shown: { level, privacy: judged.filter((verdict) => verdict.evaluation.trustlessity.level === level).every((verdict) => verdict.evaluation.trustlessity.privacy), by: lowest.provider.name },
    disagreeing: judged.filter((verdict) => verdict.evaluation.trustlessity.level !== level).map((verdict) => ({ by: verdict.provider.name, level: verdict.evaluation.trustlessity.level })),
    providers,
    functions,
    named
  }
}
