// A canonical function signature read into its types, and its selector: what core needs to hold a declaration of a name system's contracts to
// what it may claim. It takes one spelling only, so the selector of the text is the function's. Noble only.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js'

export const MAX_SIGNATURE_CHARS = 256
const MAX_TOP_LEVEL_TYPES = 16
/** Arrays and tuples inside one another: `uint256[][][][]` and `((((uint8))))` are four. */
const MAX_NESTING = 4
/** Items in one array whose length is written in the signature. */
const MAX_ARRAY_ITEMS = 64
const SELECTOR_BYTES = 4
const WORD = 32

export type AbiType =
  | { readonly kind: 'address' | 'bool' | 'string' | 'bytes' }
  | { readonly kind: 'uint' | 'int', readonly bits: number }
  | { readonly kind: 'fixed-bytes', readonly size: number }
  | { readonly kind: 'array', readonly element: AbiType }
  | { readonly kind: 'fixed-array', readonly element: AbiType, readonly length: number }
  | { readonly kind: 'tuple', readonly components: readonly AbiType[] }

export type SignatureRefusal = 'signature-too-long' | 'signature-name' | 'signature-form' | 'unknown-type' | 'array-length' | 'too-nested' | 'too-many-types'

export type ParsedSignature =
  | { readonly ok: true, readonly name: string, readonly types: readonly AbiType[] }
  | { readonly ok: false, readonly reason: SignatureRefusal }

class SignatureRefused extends Error {
  constructor (readonly reason: SignatureRefusal) { super(reason) }
}

const NAME = /^[A-Za-z_$][A-Za-z0-9_$]{0,63}$/
const TOKEN = /[A-Za-z0-9_$]*/y
const INTEGER = /^(uint|int)([1-9][0-9]{0,2})$/
const FIXED_BYTES = /^bytes([1-9][0-9]?)$/
const ARRAY_SUFFIX = /\[([0-9]*)\]/y
const ARRAY_LENGTH = /^[1-9][0-9]*$/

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
    if (!ARRAY_LENGTH.test(digits) || Number(digits) > MAX_ARRAY_ITEMS) throw new SignatureRefused('array-length')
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

/** The first four bytes of the keccak-256 of a canonical signature, as `0x` and eight lower-case hex digits. */
export const selectorOf = (signature: string): string => `0x${bytesToHex(keccak_256(utf8ToBytes(signature)).subarray(0, SELECTOR_BYTES))}`
