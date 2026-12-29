// What a provider-explained call reads as on the confirmation sheet: its values in the style of the request's own rows. Pure.
import { bytesToHex } from '@noble/hashes/utils.js'
import { shortAddress, shortened, visible } from '../../../coin-lib/eth/eth-facts.js'
import type { ExplainedCall, ExplainedValue } from './explained-call.js'

/** Parameters the sheet lists: `explainCall` returns up to 16, which is more than a person reads before a signature. */
export const MAX_PARAM_ROWS = 12
export const MAX_STRING_SHOWN = 40
/** A name drawn past this many characters keeps its last labels and leaves the first out, since the end of a name says who runs it. */
export const MAX_NAME_SHOWN = 60
/** In the sentence, a byte string this short is drawn whole; a longer one by its first and last two bytes. */
const WHOLE_HEX_DIGITS = 8
const ENDS_HEX_DIGITS = 4
/** The most bytes of a `bytes` value a parameter row draws whole: a word, which is what an address or a hash fills. */
const WHOLE_BYTES = 32
const YOU = ' (you)'

export interface DrawnParam {
  readonly name: string
  readonly value: string
}

/** A piece of the provider's sentence: its words, or a value Orivon read from the data. */
export type DrawnPart = { readonly text: string } | { readonly value: string }

export interface DrawnCall {
  /** The function as the provider names its parameters: `register(label, owner)`. */
  readonly signature: string
  readonly sentence: readonly DrawnPart[]
  readonly params: readonly DrawnParam[]
  /** How many parameters past `MAX_PARAM_ROWS` are not listed. */
  readonly more: number
  readonly note?: string
  readonly movesValue: boolean
  readonly grantsPower: boolean
}

const count = (n: number, one: string, many: string): string => `${n.toString()} ${n === 1 ? one : many}`

function shortHex (value: string): string {
  const digits = value.slice(2)
  return digits.length <= WHOLE_HEX_DIGITS ? value : `0x${digits.slice(0, ENDS_HEX_DIGITS)}...${digits.slice(-ENDS_HEX_DIGITS)}`
}

/** A name as site text, whole when it fits, else its last labels that fit behind an ellipsis; the root, which has no label, in words. */
function drawName (name: string): string {
  if (name === '') return '(root)'
  const labels = name.split('.').map(visible)
  const kept: string[] = []
  let size = 0
  for (const label of [...labels].reverse()) {
    if (size + label.length + (kept.length > 0 ? 1 : 0) > MAX_NAME_SHOWN) break
    size += label.length + (kept.length > 0 ? 1 : 0)
    kept.unshift(label)
  }
  if (kept.length === labels.length) return kept.join('.')
  return kept.length === 0 ? shortened(labels.at(-1) ?? '', MAX_NAME_SHOWN) : `...${kept.join('.')}`
}

/**
 * `value` as text. A string is the data's own, so it is drawn as site text is: hidden characters spelled out, and cut. `signer` is the account that signs, which an address in the data may be.
 * `whole` is for a place that is the value's only full drawing: an address and a byte string are not shortened there.
 */
export function drawValue (value: ExplainedValue, signer: string | undefined, whole = false): string {
  switch (value.kind) {
    case 'address': return `${whole ? value.value : shortAddress(value.value)}${signer !== undefined && value.value.toLowerCase() === signer.toLowerCase() ? YOU : ''}`
    case 'bool': return value.value ? 'true' : 'false'
    case 'uint':
    case 'int': return value.value.toString()
    case 'fixed-bytes': return whole ? value.value : shortHex(value.value)
    case 'bytes': return whole && value.value.length > 0 && value.value.length <= WHOLE_BYTES ? `0x${bytesToHex(value.value)}` : count(value.value.length, 'byte', 'bytes')
    case 'string': return value.value === '' ? '(empty)' : shortened(value.value, MAX_STRING_SHOWN)
    case 'dns-name': return drawName(value.value)
    case 'array': return count(value.items.length, 'item', 'items')
    case 'tuple': return count(value.items.length, 'field', 'fields')
  }
}

/** Whether a whole drawing of `value` still leaves part of it out: a count in place of what it holds, or a text cut. */
export function leftOut (value: ExplainedValue): boolean {
  switch (value.kind) {
    case 'bytes': return value.value.length > WHOLE_BYTES
    case 'string': return value.value !== '' && shortened(value.value, MAX_STRING_SHOWN) !== shortened(value.value, Number.MAX_SAFE_INTEGER)
    case 'dns-name': return value.value !== '' && drawName(value.value) !== value.value.split('.').map(visible).join('.')
    case 'array':
    case 'tuple': return value.items.length > 0
    default: return false
  }
}

interface ParamDrawing extends DrawnParam { readonly cut: boolean }

const isScalar = (value: ExplainedValue): boolean => value.kind !== 'array' && value.kind !== 'tuple'

/** The rows of one parameter: a short list or tuple of plain values is one row for each, anything else one row. */
function paramRowsOf (name: string, value: ExplainedValue, signer: string | undefined): readonly ParamDrawing[] {
  if ((value.kind === 'array' || value.kind === 'tuple') && value.items.length > 0 && value.items.length <= MAX_PARAM_ROWS && value.items.every(isScalar)) {
    return value.items.flatMap((item, at) => paramRowsOf(value.kind === 'array' ? `${name}[${at.toString()}]` : `${name}.${at.toString()}`, item, signer))
  }
  return [{ name, value: drawValue(value, signer, true), cut: leftOut(value) }]
}

function drawnParams (call: ExplainedCall, signer: string | undefined): readonly ParamDrawing[] {
  // The calls of a call are drawn as their sentences, so their parameter is only counted.
  return call.rows.flatMap((row) => row.name === call.callsParam ? [{ name: row.name, value: drawValue(row.value, signer), cut: false }] : paramRowsOf(row.name, row.value, signer))
}

/** Whether the parameter rows of `call` leave any part of its arguments out. */
export function hidesArguments (call: ExplainedCall, signer: string | undefined): boolean {
  const rows = drawnParams(call, signer)
  return rows.length > MAX_PARAM_ROWS || rows.some((row) => row.cut)
}

/** `wholeSentence` draws the sentence's values whole, for a call whose sentence is all that is drawn of it. */
export function drawCall (call: ExplainedCall, signer: string | undefined, wholeSentence = false): DrawnCall {
  const params = drawnParams(call, signer).map(({ name, value }): DrawnParam => ({ name, value }))
  return {
    signature: `${call.name}(${call.rows.map((row) => row.name).join(', ')})`,
    sentence: call.does.map((part): DrawnPart => part.kind === 'text' ? { text: part.text } : { value: drawValue(part.value, signer, wholeSentence) }),
    params: params.slice(0, MAX_PARAM_ROWS),
    more: Math.max(0, params.length - MAX_PARAM_ROWS),
    ...(call.note !== undefined && { note: call.note }),
    movesValue: call.movesValue,
    grantsPower: call.grantsPower
  }
}
