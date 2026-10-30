// Reads and hashes EIP-712 typed data, from the JSON text a page sends. The Account hashes with this file and the
// confirmation's decoder reads with it, so the facts a person is shown describe exactly the values that are signed.
// Anything the hash would not cover is refused rather than ignored: a domain key the domain type does not name, a
// declared field the message lacks, an alias type, a number a double cannot hold.
import { numberToBytesBE } from '@noble/curves/abstract/utils'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { concatBytes, hexToBytes } from '@noble/hashes/utils.js'
import { parseAddress } from './eth-address.js'

export type JsonValue = null | boolean | number | string | readonly JsonValue[] | { readonly [key: string]: JsonValue }
export type JsonObject = { readonly [key: string]: JsonValue }

export interface TypedField {
  readonly name: string
  readonly type: string
}

export interface TypedData {
  /** Every type of the request, `EIP712Domain` included (derived from the domain when the request leaves it out). */
  readonly types: ReadonlyMap<string, readonly TypedField[]>
  readonly primaryType: string
  readonly domain: JsonObject
  readonly message: JsonObject
}

export interface ReadTypedData {
  readonly data: TypedData
  /** The 32 bytes an Account signs: Keccak-256 of 0x1901, the domain separator and the message's struct hash. */
  readonly digest: Uint8Array
}

export const MAX_TYPED_DATA_BYTES = 131_072
const MAX_TYPES = 64
const MAX_FIELDS = 64
const MAX_TYPE_TEXT = 128
const MAX_WORK = 20_000
const MAX_NESTING = 24
const MAX_BYTES_VALUE = 65_536
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const FIXED_BYTES = /^bytes([1-9]|[12][0-9]|3[0-2])$/
const INTEGER_TYPE = /^(u?)int(8|16|24|32|40|48|56|64|72|80|88|96|104|112|120|128|136|144|152|160|168|176|184|192|200|208|216|224|232|240|248|256)$/
const DECIMAL = /^-?[0-9]{1,80}$/
const HEX_NUMBER = /^0x[0-9a-fA-F]{1,64}$/
const DOMAIN_FIELDS: readonly TypedField[] = [
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' }
]
const DOMAIN_TYPE = 'EIP712Domain'

class Refused extends Error {}

const refuse = (): never => { throw new Refused('refused') }
const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A type split into its element type and its array suffixes, outermost last: `uint8[2][]` is `uint8` and `[2, null]`. */
function splitArrays (type: string): { base: string, dims: Array<number | null> } {
  const dims: Array<number | null> = []
  let base = type
  for (;;) {
    const match = /^(.+)\[([0-9]*)\]$/.exec(base)
    if (match === null) return { base, dims }
    dims.unshift(match[2] === '' ? null : Number(match[2]))
    base = match[1] as string
    if (dims.length > 8) return refuse()
  }
}

const isAtomic = (base: string): boolean => base === 'bool' || base === 'address' || base === 'string' || base === 'bytes' || FIXED_BYTES.test(base) || INTEGER_TYPE.test(base)

/** The whole number a value of integer type `type` stands for, or null when it is not one or does not fit the type. */
export function integerValue (type: string, value: JsonValue | undefined): bigint | null {
  const match = INTEGER_TYPE.exec(type)
  if (match === null) return null
  let number: bigint
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) return null
    number = BigInt(value)
  } else if (typeof value === 'string' && DECIMAL.test(value)) number = BigInt(value)
  else if (typeof value === 'string' && match[1] === 'u' && HEX_NUMBER.test(value)) number = BigInt(value)
  else return null
  const bits = BigInt(match[2] as string)
  const [low, high] = match[1] === 'u' ? [0n, (1n << bits) - 1n] : [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n]
  return number >= low && number <= high ? number : null
}

function parseTypes (value: unknown): Map<string, TypedField[]> {
  if (!isObject(value)) return refuse()
  const names = Object.keys(value)
  if (names.length === 0 || names.length > MAX_TYPES) return refuse()
  const types = new Map<string, TypedField[]>()
  for (const name of names) {
    const fields = value[name]
    if (!IDENTIFIER.test(name) || !Array.isArray(fields) || fields.length > MAX_FIELDS) return refuse()
    const seen = new Set<string>()
    types.set(name, (fields as readonly JsonValue[]).map((field) => {
      if (!isObject(field) || typeof field.name !== 'string' || typeof field.type !== 'string' || field.type.length > MAX_TYPE_TEXT || !IDENTIFIER.test(field.name) || seen.has(field.name)) return refuse()
      seen.add(field.name)
      return { name: field.name, type: field.type }
    }))
  }
  for (const fields of types.values()) {
    for (const field of fields) {
      const { base } = splitArrays(field.type)
      if (!isAtomic(base) && !types.has(base)) refuse()
    }
  }
  return types
}

function domainTypeFor (domain: JsonObject): TypedField[] {
  const keys = Object.keys(domain)
  const fields = DOMAIN_FIELDS.filter((field) => Object.hasOwn(domain, field.name))
  return keys.length === fields.length && fields.length > 0 ? [...fields] : refuse()
}

/** The struct names reachable from `primary`, in the order EIP-712's encodeType lists them. */
function dependencies (types: ReadonlyMap<string, readonly TypedField[]>, primary: string): string[] {
  const found = new Set<string>()
  const visit = (name: string): void => {
    if (found.has(name)) return
    found.add(name)
    for (const field of types.get(name) ?? []) {
      const { base } = splitArrays(field.type)
      if (types.has(base)) visit(base)
    }
  }
  visit(primary)
  found.delete(primary)
  return [primary, ...[...found].sort()]
}

class Hasher {
  private work = 0
  private readonly typeHashes = new Map<string, Uint8Array>()
  constructor (private readonly types: ReadonlyMap<string, readonly TypedField[]>) {}

  private typeHash (name: string): Uint8Array {
    const known = this.typeHashes.get(name)
    if (known !== undefined) return known
    const text = dependencies(this.types, name).map((member) => `${member}(${(this.types.get(member) ?? []).map((field) => `${field.type} ${field.name}`).join(',')})`).join('')
    const hash = keccak_256(new TextEncoder().encode(text))
    this.typeHashes.set(name, hash)
    return hash
  }

  struct (name: string, value: JsonValue | undefined, nesting: number): Uint8Array {
    if (!isObject(value) || nesting > MAX_NESTING) return refuse()
    const fields = this.types.get(name) ?? refuse()
    const words = fields.map((field) => {
      if (!Object.hasOwn(value, field.name)) return refuse()
      return this.encode(field.type, value[field.name], nesting + 1)
    })
    return keccak_256(concatBytes(this.typeHash(name), ...words))
  }

  encode (type: string, value: JsonValue | undefined, nesting: number): Uint8Array {
    this.work += 1
    if (this.work > MAX_WORK) return refuse()
    const { base, dims } = splitArrays(type)
    if (dims.length > 0) {
      const inner = type.slice(0, type.lastIndexOf('['))
      const length = dims[dims.length - 1]
      if (!Array.isArray(value) || (length !== null && length !== undefined && value.length !== length) || nesting > MAX_NESTING) return refuse()
      return keccak_256(concatBytes(...(value as readonly JsonValue[]).map((item) => this.encode(inner, item, nesting + 1))))
    }
    if (this.types.has(base)) return this.struct(base, value, nesting)
    return atom(base, value)
  }
}

function atom (type: string, value: JsonValue | undefined): Uint8Array {
  const word = new Uint8Array(32)
  if (type === 'bool') {
    if (typeof value !== 'boolean') return refuse()
    word[31] = value ? 1 : 0
    return word
  }
  if (type === 'string') {
    if (typeof value !== 'string' || value.length > MAX_BYTES_VALUE) return refuse()
    const bytes = new TextEncoder().encode(value)
    if (new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes) !== value) return refuse()
    return keccak_256(bytes)
  }
  if (type === 'address') {
    const address = parseAddress(value)
    if (address === null) return refuse()
    word.set(address, 12)
    return word
  }
  if (type === 'bytes' || FIXED_BYTES.test(type)) {
    if (typeof value !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(value) || value.length > 2 + 2 * MAX_BYTES_VALUE) return refuse()
    const bytes = hexToBytes(value.slice(2))
    if (type === 'bytes') return keccak_256(bytes)
    if (bytes.length !== Number(type.slice(5))) return refuse()
    word.set(bytes)
    return word
  }
  const number = integerValue(type, value) ?? refuse()
  return numberToBytesBE(number < 0n ? number + (1n << 256n) : number, 32)
}

/**
 * The typed data in `payload` (UTF-8 JSON with `types`, `primaryType`, `domain` and `message`) and its signing digest, or
 * null for anything that is not a well-formed request whose every value fits its type.
 */
export function readTypedData (payload: Uint8Array): ReadTypedData | null {
  if (payload.length === 0 || payload.length > MAX_TYPED_DATA_BYTES) return null
  try {
    const parsed: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
    if (!isObject(parsed) || !isObject(parsed.domain) || !isObject(parsed.message) || typeof parsed.primaryType !== 'string') return null
    const types = parseTypes(parsed.types)
    const { domain, message, primaryType } = parsed
    if (primaryType === DOMAIN_TYPE || !types.has(primaryType)) return null
    if (!types.has(DOMAIN_TYPE)) types.set(DOMAIN_TYPE, domainTypeFor(domain))
    const domainFields = types.get(DOMAIN_TYPE) ?? refuse()
    if (Object.keys(domain).some((key) => !domainFields.some((field) => field.name === key))) return null
    const hasher = new Hasher(types)
    const separator = hasher.struct(DOMAIN_TYPE, domain, 0)
    const digest = keccak_256(concatBytes(Uint8Array.of(0x19, 0x01), separator, hasher.struct(primaryType, message, 0)))
    return { data: { types, primaryType, domain, message }, digest }
  } catch (error) {
    if (error instanceof Refused || error instanceof SyntaxError || error instanceof TypeError || error instanceof RangeError) return null
    throw error
  }
}
