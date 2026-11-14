// The ABI types a web3:// request uses (address, bool, uintN, intN, bytesN, bytes, string, tuples, fixed and dynamic arrays),
// and the encoding side: calldata is built from text a person or a page wrote, so what does not fit a type is refused.
// Decoding is in abi-decode.ts.

import { keccak_256 } from '@noble/hashes/sha3.js'
import { concat, fromHex, utf8 } from './bytes.js'
import { isHexAddress } from './eth-address.js'

export class AbiError extends Error {}

/** The deepest nesting of tuples and arrays a type may have, and the longest fixed array. */
export const MAX_TYPE_DEPTH = 8
export const MAX_FIXED_LENGTH = 65_536

export type AbiType =
  | { readonly kind: 'address' } | { readonly kind: 'bool' } | { readonly kind: 'bytes' } | { readonly kind: 'string' }
  | { readonly kind: 'uint', readonly bits: number } | { readonly kind: 'int', readonly bits: number }
  | { readonly kind: 'bytesN', readonly size: number }
  | { readonly kind: 'array', readonly of: AbiType, readonly length: number | null }
  | { readonly kind: 'tuple', readonly of: readonly AbiType[] }

/** A decoded value: integers are bigint, addresses EIP-55 text, bytes and bytesN a Uint8Array, tuples and arrays lists. */
export type AbiValue = bigint | boolean | string | Uint8Array | readonly AbiValue[]

function splitTop (text: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++
    else if (text[i] === ')') depth--
    else if (text[i] === ',' && depth === 0) {
      parts.push(text.slice(start, i))
      start = i + 1
    }
  }
  if (text !== '') parts.push(text.slice(start))
  return parts
}

/**
 * `address`, `bool`, `string`, `bytes`, `uint` and `int` (256 bits), `uint8` to `uint256`, `int8` to `int256`, `bytes1` to
 * `bytes32`, `(a,b)` for a tuple, `T[]` for a dynamic array and `T[3]` for a fixed one. A tuple has at least one member.
 * Nothing else: a type this client does not use is refused, not approximated.
 */
export function parseType (text: string, depth = 0): AbiType {
  if (depth > MAX_TYPE_DEPTH) throw new AbiError('a type nested too deep')
  const array = /^(.*)\[(\d*)\]$/.exec(text)
  if (array !== null) {
    const length = array[2] === '' ? null : Number(array[2])
    if (length !== null && (length < 1 || length > MAX_FIXED_LENGTH)) throw new AbiError(`unsupported array length in "${text}"`)
    return { kind: 'array', of: parseType(array[1] ?? '', depth + 1), length }
  }
  if (text.startsWith('(') && text.endsWith(')')) {
    const members = splitTop(text.slice(1, -1))
    if (members.length === 0 || members.some((member) => member === '')) throw new AbiError('a tuple with a missing type')
    return { kind: 'tuple', of: members.map((member) => parseType(member, depth + 1)) }
  }
  if (text === 'address' || text === 'bool' || text === 'bytes' || text === 'string') return { kind: text }
  if (text === 'uint') return { kind: 'uint', bits: 256 }
  if (text === 'int') return { kind: 'int', bits: 256 }
  const integer = /^(u?int)([1-9]\d*)$/.exec(text)
  if (integer !== null && Number(integer[2]) % 8 === 0 && Number(integer[2]) <= 256) {
    return { kind: integer[1] === 'uint' ? 'uint' : 'int', bits: Number(integer[2]) }
  }
  const fixed = /^bytes([1-9]\d?)$/.exec(text)
  if (fixed !== null && Number(fixed[1]) <= 32) return { kind: 'bytesN', size: Number(fixed[1]) }
  throw new AbiError(`unsupported ABI type "${text}"`)
}

/** The canonical spelling a selector is hashed over. */
export function typeName (type: AbiType): string {
  switch (type.kind) {
    case 'uint': return `uint${type.bits}`
    case 'int': return `int${type.bits}`
    case 'bytesN': return `bytes${type.size}`
    case 'array': return `${typeName(type.of)}[${type.length ?? ''}]`
    case 'tuple': return `(${type.of.map(typeName).join(',')})`
    default: return type.kind
  }
}

/** Whether a type is laid out by offset, and the bytes it takes in the head of its enclosing tuple. */
export interface Layout {
  readonly dynamic: boolean
  readonly head: number
}

const layouts = new WeakMap<AbiType, Layout>()

export function layoutOf (type: AbiType): Layout {
  const known = layouts.get(type)
  if (known !== undefined) return known
  let layout: Layout
  if (type.kind === 'bytes' || type.kind === 'string') layout = { dynamic: true, head: 32 }
  else if (type.kind === 'array') {
    const inner = layoutOf(type.of)
    layout = type.length === null || inner.dynamic ? { dynamic: true, head: 32 } : { dynamic: false, head: type.length * inner.head }
  } else if (type.kind === 'tuple') {
    const parts = type.of.map(layoutOf)
    layout = parts.some((part) => part.dynamic) ? { dynamic: true, head: 32 } : { dynamic: false, head: parts.reduce((sum, part) => sum + part.head, 0) }
  } else layout = { dynamic: false, head: 32 }
  layouts.set(type, layout)
  return layout
}

function word (value: bigint): Uint8Array {
  const out = new Uint8Array(32)
  let rest = value
  for (let i = 31; i >= 0 && rest > 0n; i--) {
    out[i] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return out
}

function padRight (bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(bytes.length / 32) * 32)
  out.set(bytes)
  return out
}

function toBytes (value: unknown): Uint8Array {
  if (value instanceof Uint8Array) return value
  if (typeof value === 'string' && value.startsWith('0x')) return fromHex(value)
  throw new AbiError('bytes need a Uint8Array or a 0x hex string')
}

function toBigInt (value: unknown): bigint {
  if (typeof value === 'bigint') return value
  if (typeof value === 'number' && Number.isSafeInteger(value)) return BigInt(value)
  if (typeof value === 'string' && /^(?:0x[0-9a-fA-F]+|-?\d+)$/.test(value)) return BigInt(value)
  throw new AbiError('a number needs a bigint, a safe integer, or a decimal or 0x string')
}

function encodeValue (type: AbiType, value: unknown): Uint8Array {
  switch (type.kind) {
    case 'address':
      if (typeof value !== 'string' || !isHexAddress(value)) throw new AbiError('not an address')
      return word(BigInt(value))
    case 'bool':
      if (typeof value !== 'boolean') throw new AbiError('not a bool')
      return word(value ? 1n : 0n)
    case 'uint': {
      const number = toBigInt(value)
      if (number < 0n || number >= 1n << BigInt(type.bits)) throw new AbiError(`does not fit uint${type.bits}`)
      return word(number)
    }
    case 'int': {
      const number = toBigInt(value)
      const limit = 1n << BigInt(type.bits - 1)
      if (number < -limit || number >= limit) throw new AbiError(`does not fit int${type.bits}`)
      return word(number < 0n ? (1n << 256n) + number : number)
    }
    case 'bytesN': {
      const bytes = toBytes(value)
      if (bytes.length !== type.size) throw new AbiError(`not ${type.size} bytes`)
      return padRight(bytes)
    }
    case 'bytes': {
      const bytes = toBytes(value)
      return concat(word(BigInt(bytes.length)), padRight(bytes))
    }
    case 'string': {
      if (typeof value !== 'string') throw new AbiError('not a string')
      const bytes = utf8(value)
      return concat(word(BigInt(bytes.length)), padRight(bytes))
    }
    case 'array': {
      if (!Array.isArray(value)) throw new AbiError('not a list')
      if (type.length === null) return concat(word(BigInt(value.length)), encodeSequence(value.map(() => type.of), value))
      if (value.length !== type.length) throw new AbiError(`not ${type.length} items`)
      return encodeSequence(value.map(() => type.of), value)
    }
    case 'tuple':
      if (!Array.isArray(value)) throw new AbiError('not a tuple (a list)')
      return encodeSequence(type.of, value)
  }
}

function encodeSequence (types: readonly AbiType[], values: readonly unknown[]): Uint8Array {
  if (types.length !== values.length) throw new AbiError(`${types.length} types but ${values.length} values`)
  const headTotal = types.reduce((sum, type) => sum + layoutOf(type).head, 0)
  const heads: Uint8Array[] = []
  const tails: Uint8Array[] = []
  let tailLength = 0
  types.forEach((type, index) => {
    const encoded = encodeValue(type, values[index])
    if (layoutOf(type).dynamic) {
      heads.push(word(BigInt(headTotal + tailLength)))
      tails.push(encoded)
      tailLength += encoded.length
    } else {
      heads.push(encoded)
    }
  })
  return concat(...heads, ...tails)
}

/** `abi.encode(values...)`: addresses are 0x text, numbers bigint (or a safe integer or a decimal string), bytes a Uint8Array or 0x text, tuples and arrays lists. */
export function encode (types: readonly string[], values: readonly unknown[]): Uint8Array {
  return encodeSequence(types.map((type) => parseType(type)), values)
}

/** `name(type,type)` split into its name and its types, at the top level only. */
export function splitSignature (signature: string): { name: string, types: string[] } {
  const open = signature.indexOf('(')
  if (open < 1 || !signature.endsWith(')')) throw new AbiError(`not a signature: ${signature}`)
  return { name: signature.slice(0, open), types: splitTop(signature.slice(open + 1, -1)) }
}

/** The four bytes a call starts with. */
export const selector = (signature: string): Uint8Array => keccak_256(utf8(signature)).slice(0, 4)

/** Calldata for `name(types)`. */
export function encodeCall (signature: string, args: readonly unknown[]): Uint8Array {
  return concat(selector(signature), encode(splitSignature(signature).types, args))
}
