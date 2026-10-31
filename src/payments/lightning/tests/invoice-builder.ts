// Builds BOLT 11 invoices for tests: any hrp, any fields in any order and any length, signed with a key the test owns. The reader
// refuses what a careful writer never makes, so a test of one refusal needs an invoice that is wrong in exactly that way.
import { bech32 } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'

export const TEST_KEY = new Uint8Array(32).fill(7)
export const TEST_PAYEE = secp256k1.getPublicKey(TEST_KEY, true)

export interface BuiltField {
  readonly type: number
  readonly words: readonly number[]
  /** A length to write instead of the true one, for a test of a field that lies about its size. */
  readonly claimedLength?: number
}

const wordsOf = (bytes: Uint8Array): number[] => bech32.toWords(bytes)

export const hashField = (type: number, bytes: Uint8Array): BuiltField => ({ type, words: wordsOf(bytes) })
export const paymentHashField = (hash: Uint8Array): BuiltField => hashField(1, hash)
export const secretField = (secret: Uint8Array = new Uint8Array(32).fill(0x11)): BuiltField => hashField(16, secret)
export const descriptionField = (text: string): BuiltField => hashField(13, new TextEncoder().encode(text))
export const descriptionHashField = (hash: Uint8Array): BuiltField => hashField(23, hash)
export const payeeField = (key: Uint8Array): BuiltField => hashField(19, key)

export function numberField(type: number, value: number): BuiltField {
  const words: number[] = []
  for (let rest = value; rest > 0; rest = Math.floor(rest / 32)) words.unshift(rest % 32)
  return { type, words }
}
export const expiryField = (seconds: number): BuiltField => numberField(6, seconds)
export const deltaField = (blocks: number): BuiltField => numberField(24, blocks)

/** The `9` field with these feature bits set. */
export function featuresField(bits: readonly number[]): BuiltField {
  const top = Math.max(...bits)
  const words = new Array<number>(Math.floor(top / 5) + 1).fill(0)
  for (const bit of bits) words[words.length - 1 - Math.floor(bit / 5)] = (words[words.length - 1 - Math.floor(bit / 5)] ?? 0) | (1 << (bit % 5))
  return { type: 5, words }
}

function timestampWords(seconds: number): number[] {
  const words: number[] = []
  for (let rest = seconds, i = 0; i < 7; i++, rest = Math.floor(rest / 32)) words.unshift(rest % 32)
  return words
}

function padded(words: readonly number[]): Uint8Array {
  const bits = words.map((word) => word.toString(2).padStart(5, '0')).join('').padEnd(Math.ceil((words.length * 5) / 8) * 8, '0')
  return Uint8Array.from(bits.match(/.{8}/g) ?? [], (byte) => parseInt(byte, 2))
}

export interface BuildOptions {
  readonly hrp?: string
  readonly timestamp?: number
  /** Everything after the timestamp, in order. */
  readonly fields: readonly BuiltField[]
  readonly key?: Uint8Array
  /** The recovery byte written; the true one when absent. */
  readonly recovery?: number
}

export function buildInvoice(options: BuildOptions): string {
  const hrp = options.hrp ?? 'lnbc'
  const data = [...timestampWords(options.timestamp ?? 1_800_000_000)]
  for (const field of options.fields) {
    const length = field.claimedLength ?? field.words.length
    data.push(field.type, Math.floor(length / 32), length % 32, ...field.words)
  }
  const digest = sha256(new Uint8Array([...new TextEncoder().encode(hrp), ...padded(data)]))
  const signature = secp256k1.sign(digest, options.key ?? TEST_KEY, { lowS: true })
  const bytes = new Uint8Array([...signature.toCompactRawBytes(), options.recovery ?? signature.recovery])
  return bech32.encode(hrp, [...data, ...wordsOf(bytes)], false)
}

/** A complete, valid invoice of `amountSats` for `hash`, with the fields a real wallet writes. */
export function validInvoice(options: { readonly hash: Uint8Array, readonly amountSats?: number, readonly timestamp?: number, readonly expirySeconds?: number, readonly hrp?: string, readonly extra?: readonly BuiltField[] }): string {
  const hrp = options.hrp ?? (options.amountSats === undefined ? 'lnbc' : `lnbc${String(options.amountSats * 10)}n`)
  return buildInvoice({
    hrp,
    ...(options.timestamp === undefined ? {} : { timestamp: options.timestamp }),
    fields: [paymentHashField(options.hash), secretField(), descriptionField('a test payment'), ...(options.expirySeconds === undefined ? [] : [expiryField(options.expirySeconds)]), ...(options.extra ?? [])]
  })
}
