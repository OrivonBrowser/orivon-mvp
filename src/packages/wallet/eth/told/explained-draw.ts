// What a provider-explained call reads as on the confirmation sheet: its values in the style of the request's own rows. Pure.
import { shortAddress, shortened, visible } from '../../../../wallet/eth/eth-facts.js'
import type { ExplainedCall, ExplainedValue } from './explained-call.js'

/** Parameters the sheet lists: `explainCall` returns up to 16, which is more than a person reads before a signature. */
export const MAX_PARAM_ROWS = 12
export const MAX_STRING_SHOWN = 40
/** A name drawn past this many characters keeps its last labels and leaves the first out, since the end of a name says who runs it. */
export const MAX_NAME_SHOWN = 60
/** A byte string this short is drawn whole; a longer one by its first and last two bytes. */
const WHOLE_HEX_DIGITS = 8
const ENDS_HEX_DIGITS = 4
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

/** `value` as text. A string is the data's own, so it is drawn as site text is: hidden characters spelled out, and cut. `signer` is the account that signs, which an address in the data may be. */
export function drawValue (value: ExplainedValue, signer: string | undefined): string {
  switch (value.kind) {
    case 'address': return `${shortAddress(value.value)}${signer !== undefined && value.value.toLowerCase() === signer.toLowerCase() ? YOU : ''}`
    case 'bool': return value.value ? 'true' : 'false'
    case 'uint':
    case 'int': return value.value.toString()
    case 'fixed-bytes': return shortHex(value.value)
    case 'bytes': return count(value.value.length, 'byte', 'bytes')
    case 'string': return value.value === '' ? '(empty)' : shortened(value.value, MAX_STRING_SHOWN)
    case 'dns-name': return drawName(value.value)
    case 'array': return count(value.items.length, 'item', 'items')
    case 'tuple': return count(value.items.length, 'field', 'fields')
  }
}

export function drawCall (call: ExplainedCall, signer: string | undefined): DrawnCall {
  const params = call.rows.map((row): DrawnParam => ({ name: row.name, value: drawValue(row.value, signer) }))
  return {
    signature: `${call.name}(${call.rows.map((row) => row.name).join(', ')})`,
    sentence: call.does.map((part): DrawnPart => part.kind === 'text' ? { text: part.text } : { value: drawValue(part.value, signer) }),
    params: params.slice(0, MAX_PARAM_ROWS),
    more: Math.max(0, params.length - MAX_PARAM_ROWS),
    ...(call.note !== undefined && { note: call.note }),
    movesValue: call.movesValue,
    grantsPower: call.grantsPower
  }
}
