// The words the person's Web3 Score providers give a call to a contract none of the wallet's own readers claimed, joined to the
// call's data (docs/architecture/web3-score-provider.md section Operation scores): whose words are used, whether the data fits
// the function they name, and what the sheet shows of either. Pure.
import { pickWords } from '../../trust/operation-explain.js'
import type { ProviderFunctions } from '../../trust/operation-explain.js'
import { shortName } from '../../trust/mix-words.js'
import { bytesToHex } from '@noble/hashes/utils.js'
import { shortAddress } from '../../wallet/eth/eth-facts.js'
import { drawCall } from '../../wallet/eth/explained-draw.js'
import { explainCall } from '../../wallet/eth/explained-call.js'
import type { CalldataRefusal, FunctionRefusal } from '../../wallet/eth/explained-call.js'
import { MAX_CHIPS } from '../shell/confirm-sheet/confirm-spec.js'
import type { ConfirmExplained, ConfirmFacts } from '../shell/confirm-sheet/confirm-spec.js'

export const DISAGREE_CHIP = 'Your Web3 Score providers disagree on what this function is'
/** The provider's name in the caution about data that does not fit: all the chip has room for beside the rest of its words. */
const CHIP_NAME_CHARS = 20
const SELECTOR_BYTES = 4
const LOG_TAG = '[sheet-words]'

export type SheetWords =
  | { readonly kind: 'explained', readonly headline: string, readonly explained: ConfirmExplained }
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
  return { kind: 'explained', headline: `Contract call to ${shortAddress(input.contract)}`, explained: { by: picked.by, ...drawCall(explanation.call, input.signer) } }
}

/** The one line a sheet leaves in the log: which provider explained, or why none did, in fixed words and with nothing of the request. */
export function sayWords (words: SheetWords): string {
  if (words.kind === 'explained') return `${LOG_TAG} explained by ${words.explained.by}`
  return `${LOG_TAG} not explained: ${words.why}${words.why === 'no-fit' ? ` (${words.reason})` : ''}`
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
