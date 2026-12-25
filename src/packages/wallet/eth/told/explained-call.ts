// A Web3 Score provider's explanation of one function, checked against the function it names and filled in from the calldata. Pure,
// and independent of the provider client's types: the structural input is what a parsed `functions` entry holds. Noble only (through
// abi-read.ts): the sheet that shows these rows may be loaded by the main process.
import { bytesToHex } from '@noble/hashes/utils.js'
import { decodeArguments, parseSignature, selectorOf, typeText } from '../../../coin-lib/eth/abi-read.js'
import type { AbiType, AbiValue, DecodeRefusal, SignatureRefusal } from '../../../coin-lib/eth/abi-read.js'
import { readDnsName } from '../../../coin-lib/eth/dns-name.js'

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
  /** The one `bytes[]` parameter whose items are calls to this same contract. */
  readonly calls?: string
  /** `bytes` parameters that hold a DNS wire-format name. */
  readonly show?: Readonly<Record<string, 'dns-name'>>
}

export type FunctionRefusal =
  | SignatureRefusal
  | 'selector-form' | 'selector-not-hash' | 'params-count' | 'param-name' | 'param-duplicate' | 'does-length' | 'does-text'
  | 'placeholder-form' | 'placeholder-unknown' | 'placeholder-type' | 'placeholder-count' | 'note-length' | 'note-text'
  | 'calls-unknown' | 'calls-type' | 'show-form'

export type CalldataRefusal = DecodeRefusal | 'calldata-short' | 'selector-differs' | 'dns-name'

/** A value the sheet shows for a parameter: what the data holds, or the name a `show` hint reads a `bytes` as. */
export type ExplainedValue = AbiValue | { readonly kind: 'dns-name', readonly value: string }

/** A piece of the sentence: the provider's words, or a value read from the calldata for a placeholder. */
export type DoesPart =
  | { readonly kind: 'text', readonly text: string }
  | { readonly kind: 'value', readonly param: string, readonly value: ExplainedValue }

/** One argument of the call: the provider's name for it, its type as the signature spells it, and the value the data holds. */
export interface ExplainedRow {
  readonly name: string
  readonly type: string
  readonly value: ExplainedValue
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
  /** The data of each item of the `calls` parameter, when the function names one: the calls it makes to the same contract, still to be explained. */
  readonly calls?: readonly Uint8Array[]
  /** The name of the `calls` parameter, whose value is the calls above and no value of its own to draw. */
  readonly callsParam?: string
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
  /** The places of the parameters read as names. */
  readonly names: ReadonlySet<number>
  /** The place of the `calls` parameter. */
  readonly calls: number | undefined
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

function pieces (does: string, names: readonly string[], types: readonly AbiType[], shown: ReadonlySet<number>): readonly Piece[] | FunctionRefusal {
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
    if (!SENTENCE_KINDS.has(types[param]?.kind ?? '') && !shown.has(param)) return 'placeholder-type'
    out.push({ param })
  }
  return placeholders > MAX_PLACEHOLDERS ? 'placeholder-count' : out
}

const isBytes = (type: AbiType | undefined): boolean => type?.kind === 'bytes'
const isBytesList = (type: AbiType | undefined): boolean => type?.kind === 'array' && type.element.kind === 'bytes'

/** The places of the parameters a `show` hint names, or why a hint is not one: it names a parameter that is not `bytes`, or a form that is not `dns-name`. */
function shownPlaces (show: ExplainableFunction['show'], params: readonly string[], types: readonly AbiType[]): ReadonlySet<number> | FunctionRefusal {
  const places = new Set<number>()
  for (const [name, form] of Object.entries(show ?? {})) {
    const place = params.indexOf(name)
    if (form !== 'dns-name' || !isBytes(types[place])) return 'show-form'
    places.add(place)
  }
  return places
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
  const names = shownPlaces(fn.show, fn.params, signature.types)
  if (typeof names === 'string') return refuse(names)
  const calls = fn.calls === undefined ? undefined : fn.params.indexOf(fn.calls)
  if (calls !== undefined && calls < 0) return refuse('calls-unknown')
  if (calls !== undefined && !isBytesList(signature.types[calls])) return refuse('calls-type')
  const sentence = pieces(fn.does, fn.params, signature.types, names)
  if (typeof sentence === 'string') return refuse(sentence)
  if (fn.note !== undefined) {
    if (!inRange(fn.note, MAX_NOTE_CHARS)) return refuse('note-length')
    if (BREAKS.test(fn.note)) return refuse('note-text')
  }
  return { ok: true, prepared: { name: signature.name, types: signature.types, pieces: sentence, names, calls } }
}

/** Whether `fn` follows every rule that does not need calldata: the check a reader makes to skip a function, with the reason to log. */
export function checkFunction (fn: ExplainableFunction): FunctionCheck {
  const checked = prepare(fn)
  return checked.ok ? { ok: true } : checked
}

function valueAt (values: readonly ExplainedValue[], index: number): ExplainedValue {
  const value = values[index]
  if (value === undefined) throw new Error('the decoder gave fewer values than the signature has types')
  return value
}

/** The decoded values with each one a `show` hint names read as a name, or undefined when one is not a well-formed name. */
function withNames (values: readonly AbiValue[], names: ReadonlySet<number>): readonly ExplainedValue[] | undefined {
  const out: ExplainedValue[] = []
  for (const [index, value] of values.entries()) {
    if (!names.has(index)) {
      out.push(value)
      continue
    }
    const name = value.kind === 'bytes' ? readDnsName(value.value) : undefined
    if (name === undefined) return undefined
    out.push({ kind: 'dns-name', value: name })
  }
  return out
}

/** The data of each item of the list at `place`, which the decoder has already checked is a list of byte strings. */
function itemsOf (value: AbiValue | undefined): readonly Uint8Array[] {
  if (value?.kind !== 'array') throw new Error('the calls parameter did not decode as a list')
  return value.items.map((item) => {
    if (item.kind !== 'bytes') throw new Error('an item of the calls parameter did not decode as bytes')
    return item.value
  })
}

/**
 * What `calldata` does as `fn` says: its rows and its sentence, or the reason it is not that function's call. A refusal at the
 * `function` stage means the entry is not one to explain with; at the `calldata` stage, that the data does not fit the function.
 * A string value is the data's own text and a provider names none of it, so a caller cleans it as it cleans any site's text; so is a name.
 * The items of a `calls` parameter are handed over as bytes: whose words they get is for the caller, who holds every provider's.
 */
export function explainCall (fn: ExplainableFunction, calldata: Uint8Array): Explanation {
  const checked = prepare(fn)
  if (!checked.ok) return { ok: false, stage: 'function', reason: checked.reason }
  const { name, types, pieces: sentence, names, calls } = checked.prepared
  if (calldata.length < SELECTOR_BYTES) return { ok: false, stage: 'calldata', reason: 'calldata-short' }
  if (`0x${bytesToHex(calldata.subarray(0, SELECTOR_BYTES))}` !== fn.selector) return { ok: false, stage: 'calldata', reason: 'selector-differs' }
  const decoded = decodeArguments(types, calldata.subarray(SELECTOR_BYTES))
  if (!decoded.ok) return { ok: false, stage: 'calldata', reason: decoded.reason }
  const values = withNames(decoded.values, names)
  if (values === undefined) return { ok: false, stage: 'calldata', reason: 'dns-name' }
  const rows = types.map((type, index): ExplainedRow => ({ name: fn.params[index] ?? '', type: typeText(type), value: valueAt(values, index) }))
  const does = sentence.map((piece): DoesPart => 'text' in piece
    ? { kind: 'text', text: piece.text }
    : { kind: 'value', param: fn.params[piece.param] ?? '', value: valueAt(values, piece.param) })
  return {
    ok: true,
    call: {
      selector: fn.selector, signature: fn.signature, name, rows, does,
      ...(fn.note !== undefined && { note: fn.note }), movesValue: fn.movesValue, grantsPower: fn.grantsPower,
      ...(calls !== undefined && { calls: itemsOf(decoded.values[calls]), callsParam: fn.params[calls] })
    }
  }
}
