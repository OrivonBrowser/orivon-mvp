// The words the person's Web3 Score providers give a call to a contract none of the wallet's own readers claimed, joined to the
// call's data (docs/architecture/web3-score-provider.md section Operation scores): whose words are used, whether the data fits
// the function they name, what the sheet shows of either, and the risk label that follows from them. Pure.
import { pickWords } from '../../trust/operation-explain.js'
import type { CodeNote } from '../../trust/operation-mix.js'
import type { ProviderFunctions } from '../../trust/operation-explain.js'
import { shortName } from '../../trust/mix-words.js'
import type { MixProvider } from '../../trust/score-mix.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { shortAddress } from '../../wallet/eth/eth-facts.js'
import { drawCall } from '../../wallet/eth/explained-draw.js'
import { explainCall } from '../../wallet/eth/explained-call.js'
import type { CalldataRefusal, FunctionRefusal } from '../../wallet/eth/explained-call.js'
import { riskOfCall } from '../../wallet/policy/call-risk.js'
import type { CallReading, CallRisk, ProviderAnswer } from '../../wallet/policy/call-risk.js'
import type { ScreeningRisk } from '../../wallet/policy/sign-screening.js'
import { MAX_CHIPS } from '../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmExplained, ConfirmFacts, OperationScore } from '../shell/confirm-sheet/confirm-spec.js'
import type { Rating } from './operation-rating.js'

export const DISAGREE_CHIP = 'Your Web3 Score providers disagree on what this function is'
/** The provider's name in the caution about data that does not fit: all the chip has room for beside the rest of its words. */
const CHIP_NAME_CHARS = 20
const SELECTOR_BYTES = 4
const LOG_TAG = '[sheet-words]'

export type SheetWords =
  | {
    readonly kind: 'explained'
    readonly headline: string
    readonly explained: ConfirmExplained
    /** How many providers explain the function, and whether an entry that does holds a key this client does not know: what the risk label is derived from, drawn nowhere. */
    readonly explainers: number
    readonly unknownKey: boolean
  }
  | { readonly kind: 'plain', readonly why: 'none' }
  | { readonly kind: 'plain', readonly why: 'disagree', readonly chip: string }
  | { readonly kind: 'plain', readonly why: 'no-fit', readonly reason: CalldataRefusal | FunctionRefusal, readonly chip: string }

export interface WordsInput {
  /** What each provider that judged the contract explains of it, in the person's order. */
  readonly functions: readonly ProviderFunctions[]
  readonly contract: string
  /** The data of the call, at least a selector long. */
  readonly data: Uint8Array
  /** The account that signs, so a value that is it reads "(you)". */
  readonly signer: string
}

export function wordsFor (input: WordsInput): SheetWords {
  const selector = `0x${bytesToHex(input.data.subarray(0, SELECTOR_BYTES))}`
  const picked = pickWords(input.functions, selector)
  if (picked.kind === 'none') return { kind: 'plain', why: 'none' }
  if (picked.kind === 'disagree') return { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }
  const explanation = explainCall(picked.fn, input.data)
  if (!explanation.ok) return { kind: 'plain', why: 'no-fit', reason: explanation.reason, chip: `The data does not fit the function ${shortName(picked.by, CHIP_NAME_CHARS)} names` }
  return {
    kind: 'explained',
    headline: `Contract call to ${shortAddress(input.contract)}`,
    explained: { by: picked.by, ...drawCall(explanation.call, input.signer) },
    explainers: picked.explainers,
    unknownKey: picked.fn.unknownKey === true
  }
}

/** What the risk label of a call is derived from, besides the words: the providers asked, the level shown, and the coin the transaction sends. */
export interface RiskInput {
  readonly words: SheetWords
  readonly providers: readonly MixProvider[]
  readonly score: OperationScore
  readonly value: bigint
}

const answerOf = (provider: MixProvider): ProviderAnswer => typeof provider.says === 'string' ? provider.says : 'judged'

function readingOf (words: SheetWords): CallReading {
  if (words.kind !== 'explained') return { kind: words.why }
  return { kind: 'explained', explainers: words.explainers, movesValue: words.explained.movesValue, grantsPower: words.explained.grantsPower, unknownKey: words.unknownKey }
}

/**
 * The risk of a call to a contract none of the wallet's readers claimed, given the risk its own reading set (`base`): a provider's words
 * lower it by the rule in `../../wallet/policy/call-risk.ts`, and only that rule. With no words the risk is `base`.
 */
export function riskFor (base: ScreeningRisk, input: RiskInput): CallRisk {
  return riskOfCall(base, {
    providers: input.providers.map(answerOf),
    reading: readingOf(input.words),
    level: input.score === 'not rated' ? null : input.score.level,
    sendsCoin: input.value > 0n
  })
}

export interface CallInput {
  readonly rating: Pick<Rating, 'functions' | 'providers' | 'score'>
  readonly contract: string
  readonly call: { readonly data: Uint8Array, readonly value: bigint }
  readonly signer: string
  /** The risk the wallet's own reading of the request set. */
  readonly base: ScreeningRisk
}

/** The words and the risk label of a call to a contract none of the wallet's readers claimed. */
export function readCall (input: CallInput): { readonly words: SheetWords, readonly risk: CallRisk } {
  const { rating, call } = input
  const words = wordsFor({ functions: rating.functions, contract: input.contract, data: call.data, signer: input.signer })
  return { words, risk: riskFor(input.base, { words, providers: rating.providers, score: rating.score, value: call.value }) }
}

/**
 * The one line a sheet leaves in the log: which provider explained, or why none did, which row of the rule set the risk, and, when a provider
 * was asked for the contract's code, whether that found anything and else why not; in fixed words and with nothing of the request.
 */
export function sayWords (words: SheetWords, risk: CallRisk, code?: CodeNote): string {
  const said = words.kind === 'explained' ? `explained by ${words.explained.by}` : `not explained: ${words.why}${words.why === 'no-fit' ? ` (${words.reason})` : ''}`
  const coded = code === undefined ? '' : code === 'by-code' ? '; by code' : `; no code id: ${code}`
  return `${LOG_TAG} ${said}; risk ${risk.risk} by ${risk.row}${coded}`
}

/**
 * The facts of a call with its words known. Explained, the title is Orivon's and names the address called, and the row that counted
 * the data's bytes goes: the values say what the data holds. Not explained, the facts stay as they are, with the caution when there is one.
 */
export function applyWords (facts: ConfirmFacts, words: SheetWords): ConfirmFacts {
  if (words.kind === 'explained') return { ...facts, headline: words.headline, rows: facts.rows.filter((row) => row.label !== 'Data') }
  if (words.why === 'none') return facts
  return { ...facts, chips: [...facts.chips, { kind: 'caution' as const, text: words.chip }].slice(0, MAX_CHIPS) }
}
