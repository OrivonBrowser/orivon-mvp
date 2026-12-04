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
import { MAX_EXPLAINED_ITEMS } from '../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmExplained, ConfirmFacts, ConfirmSentencePart, OperationScore } from '../shell/confirm-sheet/confirm-spec.js'
import { fitChips } from './confirm-facts.js'
import type { Rating } from './operation-rating.js'

export const DISAGREE_CHIP = 'Your Web3 Score providers disagree on what this function is'
/** The provider's name in the caution about data that does not fit: all the chip has room for beside the rest of its words. */
const CHIP_NAME_CHARS = 20
const SELECTOR_BYTES = 4
const LOG_TAG = '[sheet-words]'

/** Why a call a call makes keeps the whole call from being explained: it is too short for a selector, no provider explains it, or it makes calls itself. */
export type ItemRefusal = 'item-short' | 'item-unexplained' | 'item-nested'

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
  | { readonly kind: 'plain', readonly why: 'no-fit', readonly reason: CalldataRefusal | FunctionRefusal | ItemRefusal, readonly chip: string }

export interface WordsInput {
  /** What each provider that judged the contract explains of it, in the person's order. */
  readonly functions: readonly ProviderFunctions[]
  readonly contract: string
  /** The data of the call, at least a selector long. */
  readonly data: Uint8Array
  /** The account that signs, so a value that is it reads "(you)". */
  readonly signer: string
}

const selectorOf = (data: Uint8Array): string => `0x${bytesToHex(data.subarray(0, SELECTOR_BYTES))}`

type NoWords = Extract<SheetWords, { readonly kind: 'plain' }>

const noFit = (by: string, reason: Extract<NoWords, { readonly why: 'no-fit' }>['reason']): NoWords =>
  ({ kind: 'plain', why: 'no-fit', reason, chip: `The data does not fit the function ${shortName(by, CHIP_NAME_CHARS)} names` })

/** What the calls a call makes add to its words: their sentences, the flags they raise and how many providers explain every one. */
interface NestedWords {
  readonly items: NonNullable<ConfirmExplained['items']>
  readonly explainers: number
  readonly movesValue: boolean
  readonly grantsPower: boolean
  readonly unknownKey: boolean
}

/**
 * Every call in `items`, explained one level deep or not at all: a call no provider explains, that makes calls itself, that is too short
 * for a selector or whose data does not fit has the whole call unexplained, and so has a call providers name differently. A call's words are
 * those of the provider the block is headed by (`by`), because the block says whose words they are; the other providers decide only what
 * they agree on, the flags and how many of them explain it.
 */
function nestedWords (input: WordsInput, by: string, items: readonly Uint8Array[]): NestedWords | NoWords {
  const sentences: ConfirmSentencePart[][] = []
  const total = { explainers: Number.POSITIVE_INFINITY, movesValue: false, grantsPower: false, unknownKey: false }
  for (const data of items) {
    if (data.length < SELECTOR_BYTES) return noFit(by, 'item-short')
    const selector = selectorOf(data)
    const picked = pickWords(input.functions, selector)
    if (picked.kind === 'disagree') return { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }
    if (picked.kind !== 'words') return noFit(by, 'item-unexplained')
    const own = pickWords(input.functions.filter((provider) => provider.by === by), selector)
    if (own.kind !== 'words') return noFit(by, 'item-unexplained')
    if (picked.fn.calls !== undefined || own.fn.calls !== undefined) return noFit(by, 'item-nested')
    const explanation = explainCall({ ...own.fn, movesValue: picked.fn.movesValue, grantsPower: picked.fn.grantsPower }, data)
    if (!explanation.ok) return noFit(by, explanation.reason)
    sentences.push([...drawCall(explanation.call, input.signer).sentence])
    total.explainers = Math.min(total.explainers, picked.explainers)
    total.movesValue ||= picked.fn.movesValue
    total.grantsPower ||= picked.fn.grantsPower
    total.unknownKey ||= picked.fn.unknownKey === true
  }
  return { ...total, items: { sentences: sentences.slice(0, MAX_EXPLAINED_ITEMS), more: Math.max(0, sentences.length - MAX_EXPLAINED_ITEMS) } }
}

export function wordsFor (input: WordsInput): SheetWords {
  const picked = pickWords(input.functions, selectorOf(input.data))
  if (picked.kind === 'none') return { kind: 'plain', why: 'none' }
  if (picked.kind === 'disagree') return { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }
  const explanation = explainCall(picked.fn, input.data)
  if (!explanation.ok) return noFit(picked.by, explanation.reason)
  const nested = explanation.call.calls === undefined ? undefined : nestedWords(input, picked.by, explanation.call.calls)
  if (nested !== undefined && !('items' in nested)) return nested
  const drawn = drawCall(explanation.call, input.signer)
  return {
    kind: 'explained',
    headline: `Contract call to ${shortAddress(input.contract)}`,
    explained: {
      by: picked.by,
      ...drawn,
      ...(nested === undefined ? {} : { items: nested.items }),
      movesValue: drawn.movesValue || nested?.movesValue === true,
      grantsPower: drawn.grantsPower || nested?.grantsPower === true
    },
    explainers: Math.min(picked.explainers, nested?.explainers ?? Number.POSITIVE_INFINITY),
    unknownKey: picked.fn.unknownKey === true || nested?.unknownKey === true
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

/** How many calls a call makes, in fixed words; nothing for a call that makes none. */
function callsSaid (explained: ConfirmExplained): string {
  if (explained.items === undefined) return ''
  const total = explained.items.sentences.length + explained.items.more
  return `; ${total.toString()} ${total === 1 ? 'item' : 'items'}`
}

/**
 * The one line a sheet leaves in the log: which provider explained, or why none did, which row of the rule set the risk, and, when a provider
 * was asked for the contract's code, whether that found anything and else why not; in fixed words and with nothing of the request.
 */
export function sayWords (words: SheetWords, risk: CallRisk, code?: CodeNote): string {
  const said = words.kind === 'explained' ? `explained by ${words.explained.by}${callsSaid(words.explained)}` : `not explained: ${words.why}${words.why === 'no-fit' ? ` (${words.reason})` : ''}`
  const coded = code === undefined ? '' : code === 'by-code' ? '; by code' : `; no code id: ${code}`
  return `${LOG_TAG} ${said}; risk ${risk.risk} by ${risk.row}${coded}`
}

/**
 * The facts of a call with its words known. Explained, the title is Orivon's and names the address called, and the row that counted
 * the data's bytes goes: the values say what the data holds. Not explained, the facts stay as they are, with the caution when there is one, which takes a slot ahead of the chips of an installed Crypto.
 * `headlineRead` keeps the title and the rows of a call the browser itself already read from a declaration the person's providers confirm.
 */
export function applyWords (facts: ConfirmFacts, words: SheetWords, headlineRead = false): ConfirmFacts {
  if (words.kind === 'explained') return headlineRead ? facts : { ...facts, headline: words.headline, shellHeadline: true, rows: facts.rows.filter((row) => row.label !== 'Data') }
  if (words.why === 'none') return facts
  return { ...facts, chips: fitChips([...facts.chips, { kind: 'caution' as const, text: words.chip }]) }
}
