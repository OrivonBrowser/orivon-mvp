// A function signature read into types, and calldata decoded against them in the one layout an ABI encoder writes. Noble only: the
// call explainer built on this file is loaded by the main process. See README.md's Design notes for why the layout is held to one spelling.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'
import { toChecksumAddress } from '../sign-payloads/eth-address.js'

/** The whole calldata, selector included. */
export const MAX_CALLDATA_BYTES = 16_384
export const MAX_SIGNATURE_CHARS = 256
export const MAX_TOP_LEVEL_TYPES = 16
/** Arrays and tuples inside one another: `uint256[][][][]` and `((((uint8))))` are four. */
export const MAX_NESTING = 4
/** Items in one array, whether its length is written in the signature or read from the data. */
export const MAX_ARRAY_ITEMS = 64
const MAX_FIXED_LENGTH = 1024
const SELECTOR_BYTES = 4
const WORD = 32
/** Past any calldata this decoder takes, so a type's size can be summed without a float losing digits. */
const SIZE_CAP = 2 ** 31

export type AbiType =
  | { readonly kind: 'address' | 'bool' | 'string' | 'bytes' }
  | { readonly kind: 'uint' | 'int', readonly bits: number }
  | { readonly kind: 'fixed-bytes', readonly size: number }
  | { readonly kind: 'array', readonly element: AbiType }
  | { readonly kind: 'fixed-array', readonly element: AbiType, readonly length: number }
  | { readonly kind: 'tuple', readonly components: readonly AbiType[] }

/** A decoded value. An address is EIP-55 text, a number keeps every digit, a fixed byte string is lower-case hex and a string is the data's text, unclean. */
export type AbiValue =
  | { readonly kind: 'address', readonly value: string }
  | { readonly kind: 'bool', readonly value: boolean }
  | { readonly kind: 'uint' | 'int', readonly value: bigint }
  | { readonly kind: 'fixed-bytes', readonly value: string }
  | { readonly kind: 'bytes', readonly value: Uint8Array }
  | { readonly kind: 'string', readonly value: string }
  | { readonly kind: 'array' | 'tuple', readonly items: readonly AbiValue[] }

export type SignatureRefusal = 'signature-too-long' | 'signature-name' | 'signature-form' | 'unknown-type' | 'array-length' | 'too-nested' | 'too-many-types'

export type DecodeRefusal =
  | 'calldata-too-long' | 'short-data' | 'trailing-data' | 'offset-out-of-range' | 'offset-not-canonical' | 'length-exceeds-data' | 'too-many-items'
  | 'padding' | 'invalid-utf8' | 'dirty-address' | 'dirty-bool' | 'dirty-uint' | 'dirty-int' | 'dirty-bytes'

export type ParsedSignature =
  | { readonly ok: true, readonly name: string, readonly types: readonly AbiType[] }
  | { readonly ok: false, readonly reason: SignatureRefusal }

export type DecodeResult =
  | { readonly ok: true, readonly values: readonly AbiValue[] }
  | { readonly ok: false, readonly reason: DecodeRefusal }

class SignatureRefused extends Error {
  constructor (readonly reason: SignatureRefusal) { super(reason) }
}

class DecodeRefused extends Error {
  constructor (readonly reason: DecodeRefusal) { super(reason) }
}

const NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
const TOKEN = /[A-Za-z0-9_$]*/y
const INTEGER = /^(uint|int)([1-9][0-9]{0,2})$/
const FIXED_BYTES = /^bytes([1-9][0-9]?)$/
const ARRAY_SUFFIX = /\[([0-9]*)\]/y
const ARRAY_LENGTH = /^[1-9][0-9]{0,3}$/

function elementary (token: string): AbiType {
  if (token === 'address' || token === 'bool' || token === 'string' || token === 'bytes') return { kind: token }
  const integer = INTEGER.exec(token)
  if (integer !== null) {
    const bits = Number(integer[2])
    if (bits % 8 === 0 && bits <= 256) return { kind: integer[1] === 'uint' ? 'uint' : 'int', bits }
  }
  const size = Number(FIXED_BYTES.exec(token)?.[1])
  if (size >= 1 && size <= WORD) return { kind: 'fixed-bytes', size }
  throw new SignatureRefused('unknown-type')
}

class SignatureReader {
  pos: number

  constructor (private readonly text: string, from: number) { this.pos = from }

  atEnd (): boolean { return this.pos === this.text.length }

  peek (): string | undefined { return this.text[this.pos] }

  /** The types up to a closing parenthesis, which it consumes. */
  list (): AbiType[] {
    const types = [this.type()]
    while (this.peek() === ',') {
      this.pos += 1
      types.push(this.type())
    }
    this.close()
    return types
  }

  close (): void {
    if (this.peek() !== ')') throw new SignatureRefused('signature-form')
    this.pos += 1
  }

  type (): AbiType {
    let type: AbiType
    if (this.peek() === '(') {
      this.pos += 1
      type = { kind: 'tuple', components: this.list() }
    } else {
      TOKEN.lastIndex = this.pos
      const token = TOKEN.exec(this.text)?.[0] ?? ''
      if (token === '') throw new SignatureRefused('signature-form')
      this.pos += token.length
      type = elementary(token)
    }
    while (this.peek() === '[') type = this.suffix(type)
    return type
  }

  private suffix (element: AbiType): AbiType {
    ARRAY_SUFFIX.lastIndex = this.pos
    const match = ARRAY_SUFFIX.exec(this.text)
    if (match === null) throw new SignatureRefused('signature-form')
    this.pos += match[0].length
    const digits = match[1] ?? ''
    if (digits === '') return { kind: 'array', element }
    if (!ARRAY_LENGTH.test(digits) || Number(digits) > MAX_FIXED_LENGTH) throw new SignatureRefused('array-length')
    return { kind: 'fixed-array', element, length: Number(digits) }
  }
}

function nesting (type: AbiType): number {
  if (type.kind === 'array' || type.kind === 'fixed-array') return 1 + nesting(type.element)
  return type.kind === 'tuple' ? 1 + Math.max(0, ...type.components.map(nesting)) : 0
}

/** A canonical signature, `name(types)`: no space, no parameter name, no alias such as `uint`. */
export function parseSignature (text: string): ParsedSignature {
  try {
    if (text.length > MAX_SIGNATURE_CHARS) throw new SignatureRefused('signature-too-long')
    const open = text.indexOf('(')
    const name = open < 0 ? text : text.slice(0, open)
    if (!NAME.test(name)) throw new SignatureRefused('signature-name')
    if (open < 0) throw new SignatureRefused('signature-form')
    const reader = new SignatureReader(text, open + 1)
    let types: AbiType[] = []
    if (reader.peek() === ')') reader.close()
    else types = reader.list()
    if (!reader.atEnd()) throw new SignatureRefused('signature-form')
    if (types.length > MAX_TOP_LEVEL_TYPES) throw new SignatureRefused('too-many-types')
    if (types.some((type) => nesting(type) > MAX_NESTING)) throw new SignatureRefused('too-nested')
    return { ok: true, name, types }
  } catch (error) {
    if (error instanceof SignatureRefused) return { ok: false, reason: error.reason }
    throw error
  }
}

/** `type` as a signature spells it. */
export function typeText (type: AbiType): string {
  switch (type.kind) {
    case 'uint': case 'int': return `${type.kind}${type.bits}`
    case 'fixed-bytes': return `bytes${type.size}`
    case 'array': return `${typeText(type.element)}[]`
    case 'fixed-array': return `${typeText(type.element)}[${type.length}]`
    case 'tuple': return `(${type.components.map(typeText).join(',')})`
    default: return type.kind
  }
}

/** The first four bytes of the keccak-256 of a canonical signature, as `0x` and eight lower-case hex digits. */
export const selectorOf = (signature: string): string => `0x${bytesToHex(keccak_256(utf8ToBytes(signature)).subarray(0, SELECTOR_BYTES))}`

function isDynamic (type: AbiType): boolean {
  switch (type.kind) {
    case 'string': case 'bytes': case 'array': return true
    case 'fixed-array': return isDynamic(type.element)
    case 'tuple': return type.components.some(isDynamic)
    default: return false
  }
}

/** The bytes a static type fills in the head it sits in. */
function staticSize (type: AbiType): number {
  if (type.kind === 'fixed-array') return Math.min(SIZE_CAP, type.length * staticSize(type.element))
  if (type.kind === 'tuple') return Math.min(SIZE_CAP, type.components.reduce((sum, component) => sum + staticSize(component), 0))
  return WORD
}

const headSize = (type: AbiType): number => isDynamic(type) ? WORD : staticSize(type)

const bigOf = (bytes: Uint8Array): bigint => BigInt(`0x${bytesToHex(bytes)}`)
const isZero = (bytes: Uint8Array, from: number, to: number): boolean => bytes.subarray(from, to).every((byte) => byte === 0)
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

function utf8Text (bytes: Uint8Array): string {
  try {
    return UTF8.decode(bytes)
  } catch {
    throw new DecodeRefused('invalid-utf8')
  }
}

class Reader {
  constructor (private readonly data: Uint8Array) {}

  private word (at: number): Uint8Array {
    if (at + WORD > this.data.length) throw new DecodeRefused('short-data')
    return this.data.subarray(at, at + WORD)
  }

  private scalar (type: AbiType, at: number): AbiValue {
    const word = this.word(at)
    switch (type.kind) {
      case 'address':
        if (!isZero(word, 0, 12)) throw new DecodeRefused('dirty-address')
        return { kind: 'address', value: toChecksumAddress(word.subarray(12)) }
      case 'bool':
        if (!isZero(word, 0, WORD - 1) || (word[WORD - 1] !== 0 && word[WORD - 1] !== 1)) throw new DecodeRefused('dirty-bool')
        return { kind: 'bool', value: word[WORD - 1] === 1 }
      case 'uint': {
        const value = bigOf(word)
        if (value >> BigInt(type.bits) !== 0n) throw new DecodeRefused('dirty-uint')
        return { kind: 'uint', value }
      }
      case 'int': {
        const value = BigInt.asIntN(256, bigOf(word))
        if (BigInt.asIntN(type.bits, value) !== value) throw new DecodeRefused('dirty-int')
        return { kind: 'int', value }
      }
      case 'fixed-bytes':
        if (!isZero(word, type.size, WORD)) throw new DecodeRefused('dirty-bytes')
        return { kind: 'fixed-bytes', value: `0x${bytesToHex(word.subarray(0, type.size))}` }
      default: throw new Error(`not a scalar: ${type.kind}`)
    }
  }

  /** A static type, written in place in the head. */
  private inline (type: AbiType, at: number): AbiValue {
    if (type.kind === 'fixed-array') {
      if (type.length > MAX_ARRAY_ITEMS) throw new DecodeRefused('too-many-items')
      const step = staticSize(type.element)
      return { kind: 'array', items: Array.from({ length: type.length }, (_, index) => this.inline(type.element, at + index * step)) }
    }
    if (type.kind === 'tuple') {
      let next = at
      return { kind: 'tuple', items: type.components.map((component) => { const value = this.inline(component, next); next += staticSize(component); return value }) }
    }
    return this.scalar(type, at)
  }

  /** A dynamic type written at `at`, and where its bytes end. */
  private tail (type: AbiType, at: number): { value: AbiValue, end: number } {
    switch (type.kind) {
      case 'string': case 'bytes': return this.bytes(type.kind, at)
      case 'array': {
        const count = bigOf(this.word(at))
        const base = at + WORD
        if (count * BigInt(WORD) > BigInt(this.data.length - base)) throw new DecodeRefused('length-exceeds-data')
        if (count > BigInt(MAX_ARRAY_ITEMS)) throw new DecodeRefused('too-many-items')
        const { values, end } = this.sequence(Array.from({ length: Number(count) }, () => type.element), base)
        return { value: { kind: 'array', items: values }, end }
      }
      case 'fixed-array': {
        if (type.length > MAX_ARRAY_ITEMS) throw new DecodeRefused('too-many-items')
        const { values, end } = this.sequence(Array.from({ length: type.length }, () => type.element), at)
        return { value: { kind: 'array', items: values }, end }
      }
      case 'tuple': {
        const { values, end } = this.sequence(type.components, at)
        return { value: { kind: 'tuple', items: values }, end }
      }
      default: throw new Error(`not a dynamic type: ${type.kind}`)
    }
  }

  private bytes (kind: 'string' | 'bytes', at: number): { value: AbiValue, end: number } {
    const length = bigOf(this.word(at))
    const start = at + WORD
    if (length > BigInt(this.data.length - start)) throw new DecodeRefused('length-exceeds-data')
    const size = Number(length)
    const end = start + Math.ceil(size / WORD) * WORD
    if (end > this.data.length) throw new DecodeRefused('short-data')
    if (!isZero(this.data, start + size, end)) throw new DecodeRefused('padding')
    const body = this.data.subarray(start, start + size)
    return { value: kind === 'bytes' ? { kind, value: body.slice() } : { kind, value: utf8Text(body) }, end }
  }

  /**
   * A head of static values and offsets, then the tails the offsets name, from `base`. Each offset must be where the previous tail
   * ended, so every byte is read once and no two items share any.
   */
  sequence (types: readonly AbiType[], base: number): { values: AbiValue[], end: number } {
    const head = types.reduce((sum, type) => sum + headSize(type), 0)
    if (base + head > this.data.length) throw new DecodeRefused('short-data')
    const values: AbiValue[] = []
    let at = base
    let end = base + head
    for (const type of types) {
      if (!isDynamic(type)) {
        values.push(this.inline(type, at))
        at += staticSize(type)
        continue
      }
      const offset = bigOf(this.word(at))
      at += WORD
      if (base + Number(offset) + WORD > this.data.length) throw new DecodeRefused('offset-out-of-range')
      if (base + Number(offset) !== end) throw new DecodeRefused('offset-not-canonical')
      const item = this.tail(type, end)
      values.push(item.value)
      end = item.end
    }
    return { values, end }
  }
}

/**
 * The arguments of a call (the calldata after its selector) as `types` give them. All or nothing: data an ABI encoder would not
 * write for these types is refused, so a caller never shows a reading the contract would not make of the same bytes.
 */
export function decodeArguments (types: readonly AbiType[], data: Uint8Array): DecodeResult {
  if (data.length + SELECTOR_BYTES > MAX_CALLDATA_BYTES) return { ok: false, reason: 'calldata-too-long' }
  try {
    const { values, end } = new Reader(data).sequence(types, 0)
    if (end !== data.length) throw new DecodeRefused('trailing-data')
    return { ok: true, values }
  } catch (error) {
    if (error instanceof DecodeRefused) return { ok: false, reason: error.reason }
    throw error
  }
}
