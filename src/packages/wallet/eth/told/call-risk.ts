// The risk label of a call to a contract none of the wallet's readers claimed, when the person's Web3 Score providers explain the
// function it calls (docs/architecture/web3-score-provider.md section Operation scores). The label is Orivon's, derived from facts by
// the one rule below; a provider supplies facts, never a label. Pure: it takes the facts, main reads them from the providers' answers.
import type { ScreeningRisk } from './levels.js'

/** What one provider the person uses said of the contract, within the wait. */
export type ProviderAnswer = 'judged' | 'not-judged' | 'no-answer' | 'asking'

/** What picking the providers' words and decoding the data made of the call. */
export type CallReading =
  | {
    readonly kind: 'explained'
    /** How many providers explain the function. */
    readonly explainers: number
    /** Any provider that explains it sets the flag. */
    readonly movesValue: boolean
    readonly grantsPower: boolean
    /** An entry that explains it holds a key the reader does not know, which could be a flag added later. */
    readonly unknownKey: boolean
    /** The sheet leaves part of the arguments, or a call the call makes, out. */
    readonly hidden: boolean
  }
  /** No provider lists the function. */
  | { readonly kind: 'none' }
  | { readonly kind: 'disagree' }
  /** The data does not decode with the signature the providers agree on. */
  | { readonly kind: 'no-fit' }

export interface CallRiskFacts {
  /** The providers the person uses, one entry each: all that are on, or the first alone when mixing is off. */
  readonly providers: readonly ProviderAnswer[]
  readonly reading: CallReading
  /** The lowest level any provider gave, or `null` when none gave one. */
  readonly level: number | null
  /** The transaction sends coin, which counts as moving value whatever a provider says of the function. */
  readonly sendsCoin: boolean
}

/** The row of the rule that set a label, in fixed words: the main log carries it, so a report says why a sheet read as it did. */
export type CallRiskRow =
  | 'agreed' | 'flag' | 'level-2' | 'unknown-key' | 'not-shown'
  /** A call the call makes is one Orivon reads itself. */
  | 'own-call'
  | 'no-provider' | 'pending' | 'unreachable' | 'not-judged' | 'some-silent' | 'disagree' | 'no-fit' | 'nobody-explains' | 'level-low'
  /** The request keeps the risk Orivon's own reading set, which no provider lowers. */
  | 'floor'

/** The lowest level that earns Low, and the lowest that earns Medium. */
const LOWEST_LEVEL_FOR_LOW = 3
const LOWEST_LEVEL_FOR_MEDIUM = 2

export interface CallRisk {
  readonly risk: ScreeningRisk
  readonly row: CallRiskRow
}

const high = (row: CallRiskRow): CallRisk => ({ risk: 'high', row })

/**
 * The risk label of a call, given the risk Orivon's own reading of the request set (`base`). Only a High call is a call a provider's
 * words can lower: any other risk is Orivon's own and stays. A High call becomes Low when every provider the person uses answered,
 * judged the contract and explains the function with one signature, the data decoded, nothing is flagged, the lowest level is 3 or
 * more and no entry holds an unknown key; Medium when all that holds but a flag is set, the level is 2 or a key is unknown, and the
 * sheet shows every argument and every call made; High in
 * every other case. The rows are tried in the order they are written.
 */
export function riskOfCall (base: ScreeningRisk, facts: CallRiskFacts): CallRisk {
  if (base !== 'high') return { risk: base, row: 'floor' }
  const { providers, reading, level } = facts
  if (providers.length === 0) return high('no-provider')
  if (providers.includes('asking')) return high('pending')
  if (providers.includes('no-answer')) return high('unreachable')
  if (providers.includes('not-judged')) return high('not-judged')
  if (reading.kind === 'disagree') return high('disagree')
  if (reading.kind === 'none') return high('nobody-explains')
  if (reading.kind === 'no-fit') return high('no-fit')
  if (reading.explainers < providers.length) return high('some-silent')
  if (level === null || level < LOWEST_LEVEL_FOR_MEDIUM) return high('level-low')
  if (reading.hidden) return high('not-shown')
  if (facts.sendsCoin || reading.movesValue || reading.grantsPower) return { risk: 'medium', row: 'flag' }
  if (level < LOWEST_LEVEL_FOR_LOW) return { risk: 'medium', row: 'level-2' }
  if (reading.unknownKey) return { risk: 'medium', row: 'unknown-key' }
  return { risk: 'low', row: 'agreed' }
}
