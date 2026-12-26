// The words the person's Web3 Score providers give a call to a contract none of the readers claimed, joined to the call's data (docs/architecture/web3-score-provider.md
// section Operation scores): whose words are used, whether the data fits the function they name, what the sheet shows of either, and the risk label that follows from
// them. A provider's text stays in the `explained` block under its name, and in a caution that names it; nothing it said is worded as the browser's or the Crypto's. Pure.
import { bytesToHex } from '@noble/hashes/utils.js'
import { shortName } from '../../../../trust/mix-words.js'
import type { CryptoFacts } from '../../../../wallet/crypto.js'
import { readKnownCall } from '../../../coin-lib/eth/eth-calldata.js'
import { shortAddress } from '../../../coin-lib/eth/eth-facts.js'
import { isClaimedSelector } from './claimed-selectors.js'
import { riskOfCall } from './call-risk.js'
import type { CallReading, CallRisk, ProviderAnswer } from './call-risk.js'
import { explainCall } from './explained-call.js'
import type { CalldataRefusal, FunctionRefusal } from './explained-call.js'
import { drawCall, hidesArguments, leftOut } from './explained-draw.js'
import type { DrawnCall, DrawnPart } from './explained-draw.js'
import { withAdded } from './facts-fit.js'
import type { ScreeningRisk } from './levels.js'
import { pickWords } from './pick-words.js'
import type { ProviderFunctions } from './pick-words.js'

export const DISAGREE_CHIP = 'Your Web3 Score providers disagree on what this function is'
/** The most calls of a call that makes others are drawn, the rest counted. */
export const MAX_EXPLAINED_ITEMS = 3
/** The provider's name in the caution about data that does not fit: all the chip has room for beside the rest of its words. */
const CHIP_NAME_CHARS = 20
const SELECTOR_BYTES = 4
const LOG_TAG = '[sheet-words]'

/** The block a sheet draws of an explained call, as `Reading.explained` carries it. */
export type Explained = DrawnCall & {
  readonly by: string
  readonly items?: { readonly sentences: readonly (readonly DrawnPart[])[], readonly more: number }
}

/** Why a call a call makes keeps the whole call from being explained: it is too short for a selector, no provider explains it, or it makes calls itself. */
export type ItemRefusal = 'item-short' | 'item-unexplained' | 'item-nested'

export type SheetWords =
  | {
    readonly kind: 'explained'
    readonly headline: string
    readonly explained: Explained
    /** How many providers explain the function, and whether an entry that does holds a key the reader does not know: what the risk label is derived from, drawn nowhere. */
    readonly explainers: number
    readonly unknownKey: boolean
    /** Part of the arguments, or a call the call makes, is left out of the sheet. */
    readonly hidden: boolean
  }
  /** A call it makes is one Orivon reads itself: its own words and risk stand, never a provider's. */
  | { readonly kind: 'plain', readonly why: 'own', readonly risk: 'high' | 'severe', readonly chips: readonly string[] }
  | { readonly kind: 'plain', readonly why: 'none' }
  | { readonly kind: 'plain', readonly why: 'disagree', readonly chip: string }
  | { readonly kind: 'plain', readonly why: 'no-fit', readonly reason: CalldataRefusal | FunctionRefusal | ItemRefusal, readonly chip: string }

export interface WordsInput {
  /** What each provider that judged the contract explains of it, in the person's order. */
  readonly functions: readonly ProviderFunctions[]
  readonly contract: string
  readonly chainId: number | undefined
  /** The data of the call, at least a selector long. */
  readonly data: Uint8Array
  /** The account that signs, so a value that is it reads "(you)"; undefined when its key was not handed over. */
  readonly signer: string | undefined
}

const selectorOf = (data: Uint8Array): string => `0x${bytesToHex(data.subarray(0, SELECTOR_BYTES))}`

type NoWords = Extract<SheetWords, { readonly kind: 'plain' }>

const noFit = (by: string, reason: Extract<NoWords, { readonly why: 'no-fit' }>['reason']): NoWords =>
  ({ kind: 'plain', why: 'no-fit', reason, chip: `The data does not fit the function ${shortName(by, CHIP_NAME_CHARS)} names` })

/** What the calls a call makes add to its words: their sentences, the flags they raise and how many providers explain every one. */
interface NestedWords {
  readonly items: NonNullable<Explained['items']>
  readonly explainers: number
  readonly movesValue: boolean
  readonly grantsPower: boolean
  readonly unknownKey: boolean
  readonly hidden: boolean
}

/** Whether a call made inside another is one Orivon reads or keeps for itself. One a provider says makes calls is not: it is refused as such. */
function isOwn (input: WordsInput, data: Uint8Array): boolean {
  if (data.length < SELECTOR_BYTES || !isClaimedSelector(selectorOf(data))) return false
  const picked = pickWords(input.functions, selectorOf(data))
  return picked.kind !== 'words' || picked.fn.calls === undefined
}

/** What Orivon's own reading says of the calls made inside another that it reads or keeps for itself: all of them, the gravest first, at the risk of the gravest. */
function ownCalls (input: WordsInput, items: readonly Uint8Array[]): NoWords {
  const read = items.map((data) => {
    const reading = input.chainId === undefined ? null : readKnownCall(input.contract, BigInt(input.chainId), data)
    return {
      severe: reading?.severe === true || reading?.unlimited === true || reading?.kind === 'approval-for-all',
      said: reading === null ? ['A call inside it is one Orivon reads itself'] : [`A call inside it: ${reading.headline}`, ...reading.warnings]
    }
  })
  const gravestFirst = [...read.filter((each) => each.severe), ...read.filter((each) => !each.severe)]
  return { kind: 'plain', why: 'own', risk: gravestFirst[0]?.severe === true ? 'severe' : 'high', chips: [...new Set(gravestFirst.flatMap((each) => each.said))] }
}

/**
 * Every call in `items`, explained one level deep or not at all: a call no provider explains, that makes calls itself, that is too short
 * for a selector or whose data does not fit has the whole call unexplained, and so has a call providers name differently. A call's words are
 * those of the provider the block is headed by (`by`), because the block says whose words they are; the other providers decide only what
 * they agree on, the flags and how many of them explain it.
 */
function nestedWords (input: WordsInput, by: string, items: readonly Uint8Array[]): NestedWords | NoWords {
  // Looked for in every item before any is explained: where the page put one, and what stands before it, changes nothing.
  const own = items.filter((data) => isOwn(input, data))
  if (own.length > 0) return ownCalls(input, own)
  const sentences: DrawnPart[][] = []
  const total = { explainers: Number.POSITIVE_INFINITY, movesValue: false, grantsPower: false, unknownKey: false, hidden: items.length > MAX_EXPLAINED_ITEMS }
  for (const data of items) {
    if (data.length < SELECTOR_BYTES) return noFit(by, 'item-short')
    const selector = selectorOf(data)
    const picked = pickWords(input.functions, selector)
    if (picked.kind === 'disagree') return { kind: 'plain', why: 'disagree', chip: DISAGREE_CHIP }
    if (picked.kind !== 'words') return noFit(by, 'item-unexplained')
    const mine = pickWords(input.functions.filter((provider) => provider.by === by), selector)
    if (mine.kind !== 'words') return noFit(by, 'item-unexplained')
    if (picked.fn.calls !== undefined || mine.fn.calls !== undefined) return noFit(by, 'item-nested')
    const explanation = explainCall({ ...mine.fn, movesValue: picked.fn.movesValue, grantsPower: picked.fn.grantsPower }, data)
    if (!explanation.ok) return noFit(by, explanation.reason)
    sentences.push([...drawCall(explanation.call, input.signer, true).sentence])
    // Only the sentence is drawn of a call made, so an argument it does not name is shown nowhere.
    const named = new Set(explanation.call.does.flatMap((part) => part.kind === 'value' && !leftOut(part.value) ? [part.param] : []))
    total.hidden ||= explanation.call.rows.some((row) => !named.has(row.name))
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
    hidden: hidesArguments(explanation.call, input.signer) || nested?.hidden === true,
    unknownKey: picked.fn.unknownKey === true || nested?.unknownKey === true
  }
}

/** What the risk label of a call is derived from, besides the words: what each provider asked said, the lowest level shown, and the coin the transaction sends. */
export interface RiskInput {
  readonly words: SheetWords
  readonly providers: readonly ProviderAnswer[]
  readonly level: number | null
  readonly value: bigint
}

function readingOf (words: SheetWords): CallReading {
  if (words.kind !== 'explained') return { kind: words.why === 'own' ? 'no-fit' : words.why }
  return { kind: 'explained', explainers: words.explainers, movesValue: words.explained.movesValue, grantsPower: words.explained.grantsPower, unknownKey: words.unknownKey, hidden: words.hidden }
}

/** The risk of a call to a contract none of the readers claimed, given the risk the Crypto's own reading set (`base`): a provider's words lower it by the rule in `call-risk.ts`, and only that rule. */
export function riskFor (base: ScreeningRisk, input: RiskInput): CallRisk {
  const { words } = input
  if (words.kind === 'plain' && words.why === 'own') return { risk: base === 'severe' ? base : words.risk, row: 'own-call' }
  return riskOfCall(base, { providers: input.providers, reading: readingOf(input.words), level: input.level, sendsCoin: input.value > 0n })
}

/** How many calls a call makes, in fixed words; nothing for a call that makes none. */
function callsSaid (explained: Explained): string {
  if (explained.items === undefined) return ''
  const total = explained.items.sentences.length + explained.items.more
  return `; ${total.toString()} ${total === 1 ? 'item' : 'items'}`
}

/** The one line a sheet leaves in the log: which provider explained, or why none did, and which row of the rule set the risk; in fixed words and with nothing of the request. */
export function sayWords (words: SheetWords, risk: CallRisk): string {
  const said = words.kind === 'explained' ? `explained by ${words.explained.by}${callsSaid(words.explained)}` : `not explained: ${words.why}${words.why === 'no-fit' ? ` (${words.reason})` : ''}`
  return `${LOG_TAG} ${said}; risk ${risk.risk} by ${risk.row}`
}

/**
 * The facts of a call with its words known. Explained, the title names the address called, and the row that counted the data's bytes goes: the values say what the data holds.
 * Not explained, the facts stay as they are, with the caution when there is one. `headlineRead` keeps the title and the rows of a call the Crypto already read from a declaration
 * the person's providers confirm.
 */
export function applyWords (facts: CryptoFacts, words: SheetWords, headlineRead = false): CryptoFacts {
  if (words.kind === 'explained') return headlineRead ? facts : { ...facts, headline: words.headline, rows: facts.rows.filter((row) => row.label !== 'Data') }
  if (words.why === 'none') return facts
  if (words.why === 'own') return withAdded(facts, words.chips.map((text) => ({ kind: 'caution', text })))
  return withAdded(facts, [{ kind: 'caution', text: words.chip }])
}
