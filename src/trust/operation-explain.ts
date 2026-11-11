// Which of several Web3 Score providers' explanations of a contract's function a confirmation uses
// (docs/architecture/web3-score-provider.md section Operation scores). Pure: whether the call's data fits the function is
// ../wallet/eth/explained-call.ts's job, and drawing the words is the sheet's.
import type { ScoreFunction } from './operation-functions.js'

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
