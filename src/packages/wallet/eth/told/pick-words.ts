// Which of several Web3 Score providers' words a call takes, and whether every provider confirms a name system's declaration. Pure, over
// what the browser handed in: whether the call's data fits the function is explained-call.ts's job.
import type { ScoreFunction } from '../../../../trust/operation-functions.js'

/** The functions one provider lists for a contract; `by` is the name the provider is shown by. */
export interface ProviderFunctions {
  readonly by: string
  readonly functions: readonly ScoreFunction[]
}

export type FunctionWords =
  /** The first provider in the person's order that explains the selector gives the words; the flags are the union over every provider that does, and `explainers` counts them. */
  | { readonly kind: 'words', readonly by: string, readonly fn: ScoreFunction, readonly explainers: number }
  /** Providers name different signatures for the selector, so none of their words are used. */
  | { readonly kind: 'disagree' }
  | { readonly kind: 'none' }

/** `providers` in the person's order. Different wording is not disagreement: only the signature is compared. */
export function pickWords (providers: readonly ProviderFunctions[], selector: string): FunctionWords {
  const explaining = providers.flatMap((provider) => {
    const found = provider.functions.find((fn) => fn.selector === selector)
    return found === undefined ? [] : [{ by: provider.by, fn: found }]
  })
  const [first] = explaining
  if (first === undefined) return { kind: 'none' }
  if (explaining.some((each) => each.fn.signature !== first.fn.signature)) return { kind: 'disagree' }
  const movesValue = explaining.some((each) => each.fn.movesValue)
  const grantsPower = explaining.some((each) => each.fn.grantsPower)
  const unknownKey = explaining.some((each) => each.fn.unknownKey === true)
  return { kind: 'words', by: first.by, fn: { ...first.fn, movesValue, grantsPower, ...(unknownKey && { unknownKey: true as const }) }, explainers: explaining.length }
}

/** Why no declaration of a name call is read: one provider is still being asked, one gave no word, or a provider that judged does not list its hash (or no provider is on). */
export type NameCallDormant = 'pending' | 'some-silent' | 'unconfirmed'

export type NameCallConfirmation =
  /** Every provider the person uses judged the contract and lists the hash: their names, in the person's order. */
  | { readonly kind: 'confirmed', readonly by: readonly string[] }
  | { readonly kind: 'dormant', readonly why: NameCallDormant }

/** What one provider said of the contract, as far as confirming a declaration needs. */
export interface Confirming {
  readonly by: string
  readonly says: 'judged' | 'not-judged' | 'no-answer' | 'asking'
  readonly confirms?: readonly string[]
}

/**
 * Whether the providers confirm the declaration whose hash is `hash`: each must have answered with an evaluation that lists it, and one
 * that did not, or has not yet, leaves it unread. A provider that judged and does not list it settles the matter, so it is the reason
 * before one still being asked: asking longer would not change it.
 */
export function confirmedBy (hash: string, providers: readonly Confirming[]): NameCallConfirmation {
  const lists = (provider: Confirming): boolean => provider.confirms?.includes(hash) === true
  const judged = (provider: Confirming): boolean => provider.says === 'judged'
  if (providers.length === 0 || providers.some((provider) => judged(provider) && !lists(provider))) return { kind: 'dormant', why: 'unconfirmed' }
  if (providers.some((provider) => provider.says === 'asking')) return { kind: 'dormant', why: 'pending' }
  if (providers.some((provider) => !judged(provider))) return { kind: 'dormant', why: 'some-silent' }
  return { kind: 'confirmed', by: providers.map((provider) => provider.by) }
}
