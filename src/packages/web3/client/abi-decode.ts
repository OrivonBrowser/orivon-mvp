// Decoding what a node or a contract answered, which is untrusted. A decode refuses what it cannot read rather than guessing:
// a short answer, an offset out of range, a bool that is not 0 or 1, an address with dirty high bytes, a string that is not UTF-8.
// It also refuses more than the answer can pay for. Every value costs a word of a budget the size of the answer, and a `bytes` or a
// `string` costs the words of its length as well, charged before it is copied, so offsets that overlap cannot decode more bytes
// than the answer holds (plus a small allowance). A list must fit its own head in what remains of the answer before it is read.

import { AbiError, layoutOf, parseType, type AbiType, type AbiValue } from './abi.js'
import { strictText, toHex } from './bytes.js'
import { toChecksumAddress } from './eth-address.js'

interface Walk {
  /** The words a decode may still read or copy. */
  budget: number
}

function chargeBytes (walk: Walk, length: number): void {
  walk.budget -= Math.ceil(length / 32)
  if (walk.budget < 0) throw new AbiError('more bytes than the answer can hold')
}

function readWord (data: Uint8Array, at: number): Uint8Array {
  if (at < 0 || at + 32 > data.length) throw new AbiError('the answer is shorter than its own layout')
  return data.subarray(at, at + 32)
}

const numberOf = (cell: Uint8Array): bigint => BigInt('0x' + toHex(cell))

/** A length or an offset: it must point inside the data, which also keeps a hostile one from allocating. */
function readIndex (data: Uint8Array, at: number): number {
  const value = numberOf(readWord(data, at))
  if (value > BigInt(data.length)) throw new AbiError('an offset or length points past the answer')
  return Number(value)
}

function readBytes (data: Uint8Array, at: number, length: number): Uint8Array {
  if (at + 32 + length > data.length) throw new AbiError('the bytes run past the answer')
  return data.slice(at + 32, at + 32 + length)
}

function decodeValue (type: AbiType, data: Uint8Array, at: number, walk: Walk): AbiValue {
  if (--walk.budget < 0) throw new AbiError('more values than the answer can hold')
  switch (type.kind) {
    case 'address': {
      const cell = readWord(data, at)
      if (cell.subarray(0, 12).some((byte) => byte !== 0)) throw new AbiError('an address with non-zero high bytes')
      return toChecksumAddress('0x' + toHex(cell.subarray(12)))
    }
    case 'bool': {
      const number = numberOf(readWord(data, at))
      if (number > 1n) throw new AbiError('a bool that is neither 0 nor 1')
      return number === 1n
    }
    case 'uint': {
      const number = numberOf(readWord(data, at))
      if (number >= 1n << BigInt(type.bits)) throw new AbiError(`a value too large for uint${type.bits}`)
      return number
    }
    case 'int': {
      const unsigned = numberOf(readWord(data, at))
      const number = unsigned >= 1n << 255n ? unsigned - (1n << 256n) : unsigned
      const limit = 1n << BigInt(type.bits - 1)
      if (number < -limit || number >= limit) throw new AbiError(`a value that does not fit int${type.bits}`)
      return number
    }
    case 'bytesN': {
      const cell = readWord(data, at)
      if (cell.subarray(type.size).some((byte) => byte !== 0)) throw new AbiError('bytesN with non-zero padding')
      return cell.slice(0, type.size)
    }
    case 'bytes': {
      const length = readIndex(data, at)
      chargeBytes(walk, length)
      return readBytes(data, at, length)
    }
    case 'string': {
      const length = readIndex(data, at)
      chargeBytes(walk, length)
      const text = strictText(readBytes(data, at, length))
      if (text === null) throw new AbiError('a string that is not UTF-8')
      return text
    }
    case 'array': {
      const inner = layoutOf(type.of)
      const itemHead = inner.dynamic ? 32 : inner.head
      if (type.length !== null) return decodeItems(type.of, type.length, itemHead, data, at, walk)
      const length = readIndex(data, at)
      return decodeItems(type.of, length, itemHead, data, at + 32, walk)
    }
    case 'tuple':
      return decodeSequence(type.of, data, at, walk)
  }
}

/** `count` items of one type whose heads start at `base`. Their heads must fit in the rest of the answer before any is read. */
function decodeItems (type: AbiType, count: number, itemHead: number, data: Uint8Array, base: number, walk: Walk): AbiValue[] {
  if (count * itemHead > data.length - base) throw new AbiError('a list longer than the answer')
  const dynamic = layoutOf(type).dynamic
  const out: AbiValue[] = []
  let head = base
  for (let i = 0; i < count; i++) {
    if (dynamic) {
      const offset = readIndex(data, head)
      head += 32
      out.push(decodeValue(type, data, base + offset, walk))
    } else {
      out.push(decodeValue(type, data, head, walk))
      head += itemHead
    }
  }
  return out
}

function decodeSequence (types: readonly AbiType[], data: Uint8Array, base: number, walk: Walk): AbiValue[] {
  let head = base
  return types.map((type) => {
    const layout = layoutOf(type)
    if (layout.dynamic) {
      const offset = readIndex(data, head)
      head += 32
      return decodeValue(type, data, base + offset, walk)
    }
    const value = decodeValue(type, data, head, walk)
    head += layout.head
    return value
  })
}

/** `abi.decode(data, types)` over types already parsed. It reads at most as many values as the answer has words. */
export function decodeTypes (types: readonly AbiType[], data: Uint8Array): AbiValue[] {
  return decodeSequence(types, data, 0, { budget: Math.floor(data.length / 32) + 16 })
}

export function decode (types: readonly string[], data: Uint8Array): AbiValue[] {
  return decodeTypes(types.map((type) => parseType(type)), data)
}

export type Revert =
  | { readonly kind: 'reason', readonly reason: string }
  | { readonly kind: 'panic', readonly code: bigint }
  | { readonly kind: 'custom', readonly selector: string, readonly data: Uint8Array }
  | { readonly kind: 'empty' }

/** What a reverted call said: `Error(string)`, `Panic(uint256)`, a custom error (its selector and data), or nothing. */
export function decodeRevert (data: Uint8Array): Revert {
  if (data.length < 4) return { kind: 'empty' }
  const head = toHex(data.subarray(0, 4))
  try {
    if (head === '08c379a0') return { kind: 'reason', reason: decode(['string'], data.subarray(4))[0] as string }
    if (head === '4e487b71') return { kind: 'panic', code: decode(['uint256'], data.subarray(4))[0] as bigint }
  } catch {
    // A malformed Error(string) is reported as the unknown error it is.
  }
  return { kind: 'custom', selector: '0x' + head, data: data.slice(4) }
}
