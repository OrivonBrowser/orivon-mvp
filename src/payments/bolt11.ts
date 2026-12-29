// A reader of BOLT 11 invoices: what a payment to a Lightning invoice needs of one, and nothing it would have to
// guess at. It refuses what the specification tells a reader to refuse, instead of skipping it, so two readers
// cannot take different hashes or amounts from one string. Pure: no clock, no network.

import { bech32 } from '@scure/base'
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'

/** The longest invoice read: real ones, with route hints and a long description, are far shorter. */
export const MAX_INVOICE_CHARS = 4096

export type InvoiceNetwork = 'bitcoin' | 'testnet' | 'signet' | 'regtest'

export interface Bolt11Invoice {
  readonly hrp: string
  readonly network: InvoiceNetwork
  /** Millisatoshis, or null for an invoice that names no amount. */
  readonly amountMsat: bigint | null
  /** Seconds since the epoch. */
  readonly timestamp: number
  readonly expirySeconds: number
  /** Seconds since the epoch: the timestamp plus the expiry. */
  readonly expiresAt: number
  readonly minFinalCltvExpiryDelta: number
  readonly paymentHash: Uint8Array
  readonly paymentSecret: Uint8Array
  /** The payee's node key, 33 bytes: the invoice's `n` field when it has one, else recovered from the signature. */
  readonly payee: Uint8Array
  readonly description: string | null
  readonly descriptionHash: Uint8Array | null
}

export type Bolt11Failure =
  | 'too-long' | 'bech32' | 'prefix' | 'amount' | 'truncated' | 'field' | 'duplicate' | 'p' | 's' | 'description' | 'features' | 'signature'

export class Bolt11Error extends Error {
  override readonly name = 'Bolt11Error'
  constructor(readonly reason: Bolt11Failure, message: string) { super(message) }
}

const NETWORKS: Readonly<Record<string, InvoiceNetwork>> = { bc: 'bitcoin', tb: 'testnet', tbs: 'signet', bcrt: 'regtest' }

/** `bcrt` and `tbs` come before `bc` and `tb`, so a regtest or signet prefix is never read as mainnet or testnet with a stray letter. */
const HRP = /^ln(bcrt|tbs|bc|tb)(?:([1-9]\d{0,17})([munp])?)?$/

/** Millisatoshis in one unit of each multiplier; `p` is a tenth, so its amount must be a multiple of ten. */
const MSAT_PER_UNIT: Readonly<Record<string, bigint>> = { '': 100_000_000_000n, m: 100_000_000n, u: 100_000n, n: 100n }

/** Even feature bits a reader of an invoice understands (BOLT 9): the others are required by the payee, and make the invoice unpayable by this reader. */
const KNOWN_FEATURE_BITS: ReadonlySet<number> = new Set([0, 8, 12, 14, 16, 24, 36, 44, 48])

const TIMESTAMP_WORDS = 7
const SIGNATURE_WORDS = 104
const DEFAULT_EXPIRY_SECONDS = 3600
const DEFAULT_CLTV_DELTA = 18
/** A number field of more than 40 bits is not an expiry or a delta anyone means. */
const MAX_NUMBER_WORDS = 8

const TAG = { p: 1, d: 13, n: 19, h: 23, x: 6, c: 24, s: 16, features: 5 } as const

const fail = (reason: Bolt11Failure, message: string): never => { throw new Bolt11Error(reason, message) }

export interface ParsedHrp {
  readonly network: InvoiceNetwork
  readonly amountMsat: bigint | null
}

/** The currency and the amount of the human-readable part, or a failure when it is anything but a defined one. */
export function parseHrp(hrp: string): ParsedHrp {
  const match = HRP.exec(hrp)
  if (match === null) return fail(/^ln(?:bcrt|tbs|bc|tb)/.test(hrp) ? 'amount' : 'prefix', 'not a Lightning prefix')
  const network = NETWORKS[match[1] ?? '']
  if (network === undefined) return fail('prefix', 'not a Lightning prefix')
  if (match[2] === undefined) return { network, amountMsat: null }
  const units = BigInt(match[2])
  const multiplier = match[3] ?? ''
  if (multiplier === 'p') {
    if (units % 10n !== 0n) return fail('amount', 'an amount under a millisatoshi')
    return { network, amountMsat: units / 10n }
  }
  return { network, amountMsat: units * (MSAT_PER_UNIT[multiplier] ?? 0n) }
}

/** Words of 5 bits as bytes, the last byte padded with zero bits: how the signed data is made. */
function paddedBytes(words: readonly number[]): Uint8Array {
  const out = new Uint8Array(Math.ceil((words.length * 5) / 8))
  let bits = 0
  let held = 0
  let at = 0
  for (const word of words) {
    held = (held << 5) | word
    bits += 5
    while (bits >= 8) {
      bits -= 8
      out[at++] = (held >> bits) & 0xff
    }
    held &= (1 << bits) - 1
  }
  if (bits > 0) out[at] = (held << (8 - bits)) & 0xff
  return out
}

function bytesOf(words: number[], what: string): Uint8Array {
  try {
    return bech32.fromWords(words)
  } catch {
    return fail('field', `${what} is not padded with zeros`)
  }
}

function numberOf(words: readonly number[], what: string): number {
  if (words.length > MAX_NUMBER_WORDS) return fail('field', `${what} is longer than any value`)
  return words.reduce((sum, word) => sum * 32 + word, 0)
}

/** The odd bits are optional and ignored; an even bit is required, so one this reader does not know ends the read. */
function checkFeatures(words: readonly number[]): void {
  for (let place = 0; place < words.length; place++) {
    const word = words[words.length - 1 - place] ?? 0
    for (let bit = 0; bit < 5; bit++) {
      const index = place * 5 + bit
      if (((word >> bit) & 1) === 1 && index % 2 === 0 && !KNOWN_FEATURE_BITS.has(index)) fail('features', `the invoice requires feature ${String(index)}`)
    }
  }
}

interface Fields {
  p?: Uint8Array
  s?: Uint8Array
  d?: string
  h?: Uint8Array
  n?: Uint8Array
  x?: number
  c?: number
  features?: true
}

function readFields(words: readonly number[]): Fields {
  const fields: Fields = {}
  const once = <K extends keyof Fields>(key: K, value: NonNullable<Fields[K]>): void => {
    if (fields[key] !== undefined) fail(key === 'p' ? 'p' : key === 's' ? 's' : 'duplicate', `the invoice has two ${key} fields`)
    fields[key] = value
  }
  let at = 0
  while (at < words.length) {
    if (at + 3 > words.length) fail('truncated', 'a field ends before its length does')
    const type = words[at] ?? 0
    const length = (words[at + 1] ?? 0) * 32 + (words[at + 2] ?? 0)
    const end = at + 3 + length
    if (end > words.length) fail('truncated', 'a field is longer than the invoice')
    const data = words.slice(at + 3, end)
    at = end
    switch (type) {
      case TAG.p:
        if (length !== 52) fail('p', 'the payment hash is not 52 words')
        once('p', bytesOf(data, 'the payment hash'))
        break
      case TAG.s:
        if (length !== 52) fail('s', 'the payment secret is not 52 words')
        once('s', bytesOf(data, 'the payment secret'))
        break
      case TAG.h:
        if (length !== 52) fail('field', 'the description hash is not 52 words')
        once('h', bytesOf(data, 'the description hash'))
        break
      case TAG.n:
        if (length !== 53) fail('field', 'the payee key is not 53 words')
        once('n', bytesOf(data, 'the payee key'))
        break
      case TAG.d:
        try {
          once('d', new TextDecoder('utf-8', { fatal: true }).decode(bytesOf(data, 'the description')))
        } catch (error) {
          if (error instanceof Bolt11Error) throw error
          fail('description', 'the description is not UTF-8')
        }
        break
      case TAG.x: once('x', numberOf(data, 'the expiry')); break
      case TAG.c: once('c', numberOf(data, 'the final delta')); break
      case TAG.features:
        checkFeatures(data)
        once('features', true)
        break
      default: break
    }
  }
  return fields
}

/** The signature over the invoice, checked against the payee's `n` field or, without one, recovered from it. */
function payeeOf(hrp: string, dataWords: readonly number[], signature: Uint8Array, claimed: Uint8Array | undefined): Uint8Array {
  const recovery = signature[64] ?? 4
  if (recovery > 3) return fail('signature', 'the recovery id is not 0 to 3')
  const digest = sha256(new Uint8Array([...new TextEncoder().encode(hrp), ...paddedBytes(dataWords)]))
  const compact = signature.subarray(0, 64)
  try {
    if (claimed !== undefined) {
      if (!secp256k1.verify(compact, digest, claimed, { lowS: true })) return fail('signature', 'the signature does not verify for the payee key')
      return claimed
    }
    return secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
  } catch (error) {
    if (error instanceof Bolt11Error) throw error
    return fail('signature', 'the signature is not valid')
  }
}

/** Reads an invoice, or throws `Bolt11Error` for anything BOLT 11 tells a reader to refuse. */
export function decodeBolt11(text: string): Bolt11Invoice {
  if (typeof text !== 'string' || text.length > MAX_INVOICE_CHARS) return fail('too-long', 'not an invoice')
  let decoded: { prefix: string, words: number[] }
  try {
    decoded = bech32.decode(text as `${string}1${string}`, false)
  } catch {
    return fail('bech32', 'not a bech32 string')
  }
  const { prefix, words } = decoded
  if (words.length < TIMESTAMP_WORDS + SIGNATURE_WORDS) return fail('bech32', 'too short to hold a signature')
  const { network, amountMsat } = parseHrp(prefix)
  const dataWords = words.slice(0, words.length - SIGNATURE_WORDS)
  const fields = readFields(dataWords.slice(TIMESTAMP_WORDS))
  if (fields.p === undefined) return fail('p', 'the invoice has no payment hash')
  if (fields.s === undefined) return fail('s', 'the invoice has no payment secret')
  if ((fields.d === undefined) === (fields.h === undefined)) return fail('description', 'the invoice needs one description or one description hash')
  const signature = bytesOf(words.slice(words.length - SIGNATURE_WORDS), 'the signature')
  const payee = payeeOf(prefix, dataWords, signature, fields.n)
  const timestamp = numberOf(dataWords.slice(0, TIMESTAMP_WORDS), 'the timestamp')
  const expirySeconds = fields.x ?? DEFAULT_EXPIRY_SECONDS
  return {
    hrp: prefix,
    network,
    amountMsat,
    timestamp,
    expirySeconds,
    expiresAt: timestamp + expirySeconds,
    minFinalCltvExpiryDelta: fields.c ?? DEFAULT_CLTV_DELTA,
    paymentHash: fields.p,
    paymentSecret: fields.s,
    payee,
    description: fields.d ?? null,
    descriptionHash: fields.h ?? null
  }
}
