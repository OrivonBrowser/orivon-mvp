// A Web3 Score provider's explanation of one function, checked against the function it names and filled in from the calldata. Pure,
// and independent of the provider client's types: the structural input is what a parsed `functions` entry holds. Noble only (through
// abi-read.ts): the sheet that shows these rows may be loaded by the main process.
import { bytesToHex } from '@noble/hashes/utils.js'
import { decodeArguments, parseSignature, selectorOf, typeText } from './abi-read.js'
import type { AbiType, AbiValue, DecodeRefusal, SignatureRefusal } from './abi-read.js'

export const MAX_DOES_CHARS = 100
export const MAX_NOTE_CHARS = 300
export const MAX_PLACEHOLDERS = 4

/** What a provider says one function does, as its evaluation lists it. */
export interface ExplainableFunction {
  readonly selector: string
  readonly signature: string
  readonly params: readonly string[]
  readonly does: string
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
}

export type FunctionRefusal =
  | SignatureRefusal
  | 'selector-form' | 'selector-not-hash' | 'params-count' | 'param-name' | 'param-duplicate' | 'does-length' | 'does-text'
  | 'placeholder-form' | 'placeholder-unknown' | 'placeholder-type' | 'placeholder-count' | 'note-length' | 'note-text'

export type CalldataRefusal = DecodeRefusal | 'calldata-short' | 'selector-differs'

/** A piece of the sentence: the provider's words, or a value read from the calldata for a placeholder. */
export type DoesPart =
  | { readonly kind: 'text', readonly text: string }
  | { readonly kind: 'value', readonly param: string, readonly value: AbiValue }

/** One argument of the call: the provider's name for it, its type as the signature spells it, and the value the data holds. */
export interface ExplainedRow {
  readonly name: string
  readonly type: string
  readonly value: AbiValue
}

export interface ExplainedCall {
  readonly selector: string
  readonly signature: string
  /** The function's name, the part of the signature before its parenthesis. */
  readonly name: string
  readonly rows: readonly ExplainedRow[]
  readonly does: readonly DoesPart[]
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
}

export type FunctionCheck =
  | { readonly ok: true }
  | { readonly ok: false, readonly reason: FunctionRefusal }

export type Explanation =
  | { readonly ok: true, readonly call: ExplainedCall }
  | { readonly ok: false, readonly stage: 'function', readonly reason: FunctionRefusal }
  | { readonly ok: false, readonly stage: 'calldata', readonly reason: CalldataRefusal }

type Piece = { readonly text: string } | { readonly param: number }

interface Prepared {
  readonly name: string
  readonly types: readonly AbiType[]
  readonly pieces: readonly Piece[]
}

const SELECTOR = /^0x[0-9a-f]{8}$/
const PARAM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/
/** A control character or any separator that starts a new line. */
const BREAKS = /[\p{Cc}\p{Zl}\p{Zp}]/u
const BRACE = /[{}]/
/** The kinds of param a sentence can name: a scalar the sheet knows how to draw. */
const SENTENCE_KINDS: ReadonlySet<string> = new Set(['address', 'bool', 'uint', 'int', 'fixed-bytes', 'string'])
const SELECTOR_BYTES = 4

/** The length of `text` in code points, read only when it is short enough to be within `max`. */
const inRange = (text: string, max: number): boolean => text.length >= 1 && text.length <= 2 * max && Array.from(text).length <= max

function pieces (does: string, names: readonly string[], types: readonly AbiType[]): readonly Piece[] | FunctionRefusal {
  if (!inRange(does, MAX_DOES_CHARS)) return 'does-length'
  if (BREAKS.test(does)) return 'does-text'
  const out: Piece[] = []
  let placeholders = 0
  for (const [index, part] of does.split(/(\{[^{}]*\})/).entries()) {
    if (index % 2 === 0) {
      if (BRACE.test(part)) return 'placeholder-form'
      if (part !== '') out.push({ text: part })
      continue
    }
    const name = part.slice(1, -1)
    if (!PARAM_NAME.test(name)) return 'placeholder-form'
    placeholders += 1
    const param = names.indexOf(name)
    if (param < 0) return 'placeholder-unknown'
    if (!SENTENCE_KINDS.has(types[param]?.kind ?? '')) return 'placeholder-type'
    out.push({ param })
  }
  return placeholders > MAX_PLACEHOLDERS ? 'placeholder-count' : out
}

function prepare (fn: ExplainableFunction): { readonly ok: true, readonly prepared: Prepared } | { readonly ok: false, readonly reason: FunctionRefusal } {
  const refuse = (reason: FunctionRefusal): { readonly ok: false, readonly reason: FunctionRefusal } => ({ ok: false, reason })
  if (!SELECTOR.test(fn.selector)) return refuse('selector-form')
  const signature = parseSignature(fn.signature)
  if (!signature.ok) return refuse(signature.reason)
  if (selectorOf(fn.signature) !== fn.selector) return refuse('selector-not-hash')
  if (fn.params.length !== signature.types.length) return refuse('params-count')
  if (!fn.params.every((name) => PARAM_NAME.test(name))) return refuse('param-name')
  if (new Set(fn.params).size !== fn.params.length) return refuse('param-duplicate')
  const sentence = pieces(fn.does, fn.params, signature.types)
  if (typeof sentence === 'string') return refuse(sentence)
  if (fn.note !== undefined) {
    if (!inRange(fn.note, MAX_NOTE_CHARS)) return refuse('note-length')
    if (BREAKS.test(fn.note)) return refuse('note-text')
  }
  return { ok: true, prepared: { name: signature.name, types: signature.types, pieces: sentence } }
}

/** Whether `fn` follows every rule that does not need calldata: the check a reader makes to skip a function, with the reason to log. */
export function checkFunction (fn: ExplainableFunction): FunctionCheck {
  const checked = prepare(fn)
  return checked.ok ? { ok: true } : checked
}

function valueAt (values: readonly AbiValue[], index: number): AbiValue {
  const value = values[index]
  if (value === undefined) throw new Error('the decoder gave fewer values than the signature has types')
  return value
}

/**
 * What `calldata` does as `fn` says: its rows and its sentence, or the reason it is not that function's call. A refusal at the
 * `function` stage means the entry is not one to explain with; at the `calldata` stage, that the data does not fit the function.
 * A string value is the data's own text and a provider names none of it, so a caller cleans it as it cleans any site's text.
 */
export function explainCall (fn: ExplainableFunction, calldata: Uint8Array): Explanation {
  const checked = prepare(fn)
  if (!checked.ok) return { ok: false, stage: 'function', reason: checked.reason }
  const { name, types, pieces: sentence } = checked.prepared
  if (calldata.length < SELECTOR_BYTES) return { ok: false, stage: 'calldata', reason: 'calldata-short' }
  if (`0x${bytesToHex(calldata.subarray(0, SELECTOR_BYTES))}` !== fn.selector) return { ok: false, stage: 'calldata', reason: 'selector-differs' }
  const decoded = decodeArguments(types, calldata.subarray(SELECTOR_BYTES))
  if (!decoded.ok) return { ok: false, stage: 'calldata', reason: decoded.reason }
  const rows = types.map((type, index): ExplainedRow => ({ name: fn.params[index] ?? '', type: typeText(type), value: valueAt(decoded.values, index) }))
  const does = sentence.map((piece): DoesPart => 'text' in piece
    ? { kind: 'text', text: piece.text }
    : { kind: 'value', param: fn.params[piece.param] ?? '', value: valueAt(decoded.values, piece.param) })
  return {
    ok: true,
    call: { selector: fn.selector, signature: fn.signature, name, rows, does, ...(fn.note !== undefined && { note: fn.note }), movesValue: fn.movesValue, grantsPower: fn.grantsPower }
  }
}
