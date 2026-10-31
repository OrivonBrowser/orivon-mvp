// Independently recomputes every row of src/payments/lightning/bolt11-vectors.json with node:crypto and BigInt only.
//
// A VERIFIER, NOT A GENERATOR: nothing here writes the table, whose rows were copied from the invoices BOLT 11 publishes
// (11-payment-encoding.md and bolt11/invoice-test.json). The reader in src/payments/lightning/bolt11.ts (scure, noble) is checked
// against the same rows by its own tests; agreement of two stacks is the point. check-vectors.mjs refuses this file if it imports
// anything but node:* and files of this folder.
//
// Everything here is transcribed from BIP-173 (the checksum) and BOLT 11 (the human-readable part, the tagged fields and the signature),
// never from the reader. Signatures are verified and recovered, never made.

import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

const TABLE = new URL('../../src/payments/lightning/bolt11-vectors.json', import.meta.url)

/** Rows the table must keep. Raise when rows are added; never lower. */
export const FLOORS = { valid: 16, invalid: 15, amounts: 11, badAmounts: 13 }
export const MINIMUM = Object.values(FLOORS).reduce((sum, count) => sum + count, 0)

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'

const sha256 = (bytes) => createHash('sha256').update(bytes).digest()
const hex = (bytes) => Buffer.from(bytes).toString('hex')
const int = (bytes) => BigInt(`0x${hex(bytes) || '0'}`)
const bytes32 = (value) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const mod = (value, modulus) => ((value % modulus) + modulus) % modulus

function power (base, exponent, modulus) {
  let result = 1n
  let square = mod(base, modulus)
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * square) % modulus
    square = (square * square) % modulus
  }
  return result
}
const inverse = (value, modulus) => power(value, modulus - 2n, modulus)

// Affine points [x, y]; null is the point at infinity.
function add (a, b) {
  if (a === null) return b
  if (b === null) return a
  if (a[0] === b[0]) {
    if (mod(a[1] + b[1], P) === 0n) return null
    const slope = mod(3n * a[0] * a[0] * inverse(2n * a[1], P), P)
    const x = mod(slope * slope - 2n * a[0], P)
    return [x, mod(slope * (a[0] - x) - a[1], P)]
  }
  const slope = mod((b[1] - a[1]) * inverse(b[0] - a[0], P), P)
  const x = mod(slope * slope - a[0] - b[0], P)
  return [x, mod(slope * (a[0] - x) - a[1], P)]
}
function multiply (point, scalar) {
  let result = null
  let addend = point
  for (let k = mod(scalar, N); k > 0n; k >>= 1n) {
    if (k & 1n) result = add(result, addend)
    addend = add(addend, addend)
  }
  return result
}
function lift (x, odd) {
  if (x >= P) return null
  const y = power(x * x * x + 7n, (P + 1n) / 4n, P)
  if ((y * y) % P !== mod(x * x * x + 7n, P)) return null
  return [x, (y % 2n === 1n) === odd ? y : P - y]
}
const compress = (point) => Buffer.concat([Buffer.from([point[1] % 2n === 0n ? 2 : 3]), bytes32(point[0])])
const decompress = (key) => (key.length === 33 && (key[0] === 2 || key[0] === 3) ? lift(int(key.subarray(1)), key[0] === 3) : null)

/** The key that signed `digest` with (r, s) and recovery id 0 to 3, or null when none did. */
function recover (digest, r, s, id) {
  if (r < 1n || r >= N || s < 1n || s >= N || id > 3) return null
  const x = r + (id >= 2 ? N : 0n)
  const point = lift(x, (id & 1) === 1)
  if (point === null) return null
  const rInverse = inverse(r, N)
  const sum = add(multiply(point, s), multiply(G, mod(-int(digest), N)))
  return sum === null ? null : multiply(sum, rInverse)
}

/** An ECDSA signature by the 33-byte key `key`; the low-S rule is applied when `lowS` is set. */
function verifies (key, digest, r, s, lowS) {
  const q = decompress(key)
  if (q === null || r < 1n || r >= N || s < 1n || s >= N || (lowS && s > N / 2n)) return false
  const w = inverse(s, N)
  const point = add(multiply(G, mod(int(digest) * w, N)), multiply(q, mod(r * w, N)))
  return point !== null && mod(point[0], N) === r
}

function polymod (values) {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let check = 1
  for (const value of values) {
    const top = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) check ^= generators[i]
  }
  return check >>> 0
}

/** `{ prefix, words }` of a bech32 string of any length, or null when it is not one. */
function bech32 (text) {
  if (text !== text.toLowerCase() && text !== text.toUpperCase()) return null
  const lower = text.toLowerCase()
  const at = lower.lastIndexOf('1')
  if (at < 1 || at + 7 > lower.length) return null
  const words = [...lower.slice(at + 1)].map((char) => CHARSET.indexOf(char))
  if (words.includes(-1) || [...lower.slice(0, at)].some((char) => char.charCodeAt(0) < 33 || char.charCodeAt(0) > 126)) return null
  const prefix = lower.slice(0, at)
  const expand = [...prefix].map((char) => char.charCodeAt(0) >> 5).concat([0], [...prefix].map((char) => char.charCodeAt(0) & 31))
  if (polymod([...expand, ...words]) !== 1) return null
  return { prefix, words: words.slice(0, -6) }
}

/** Words of 5 bits as bytes: padding must be zero and shorter than a word, unless `pad` takes it as the signed data does. */
function toBytes (words, pad) {
  let bits = ''
  for (const word of words) bits += word.toString(2).padStart(5, '0')
  const extra = bits.length % 8
  if (!pad && (extra >= 5 || /1/.test(bits.slice(bits.length - extra)))) return null
  const whole = pad ? bits.padEnd(Math.ceil(bits.length / 8) * 8, '0') : bits.slice(0, bits.length - extra)
  return Buffer.from((whole.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)))
}
const numeric = (words) => words.reduce((sum, word) => sum * 32n + BigInt(word), 0n)

const MULTIPLIER_MSAT = { '': 100_000_000_000n, m: 100_000_000n, u: 100_000n, n: 100n }

/** `{ currency, amountMsat }` of a human-readable part, or null when BOLT 11 does not define it. */
export function readPrefix (prefix) {
  const currencies = { lnbcrt: 'regtest', lntbs: 'signet', lnbc: 'bitcoin', lntb: 'testnet' }
  const head = Object.keys(currencies).find((name) => prefix.startsWith(name))
  if (head === undefined) return null
  const rest = prefix.slice(head.length)
  if (rest === '') return { network: currencies[head], amountMsat: null }
  const digits = rest.replace(/[munp]$/, '')
  const multiplier = rest.slice(digits.length)
  if (!/^[1-9][0-9]{0,17}$/.test(digits)) return null
  const units = BigInt(digits)
  if (multiplier === 'p') return units % 10n === 0n ? { network: currencies[head], amountMsat: units / 10n } : null
  return { network: currencies[head], amountMsat: units * MULTIPLIER_MSAT[multiplier] }
}

const FEATURES_WE_KNOW = new Set([0, 8, 12, 14, 16, 24, 36, 44, 48])

/** The facts of an invoice, or `{ refused }` naming why a reader must not pay it. */
export function readInvoice (text) {
  const decoded = bech32(text)
  if (decoded === null) return { refused: 'not bech32' }
  const head = readPrefix(decoded.prefix)
  if (head === null) return { refused: 'prefix' }
  if (decoded.words.length < 7 + 104) return { refused: 'too short' }
  const body = decoded.words.slice(0, -104)
  const fields = new Map()
  const seen = []
  for (let at = 7; at < body.length;) {
    if (at + 3 > body.length) return { refused: 'truncated' }
    const type = body[at]
    const length = body[at + 1] * 32 + body[at + 2]
    if (at + 3 + length > body.length) return { refused: 'truncated' }
    const data = body.slice(at + 3, at + 3 + length)
    at += 3 + length
    seen.push(type)
    const fixed = { 1: 52, 16: 52, 23: 52, 19: 53 }[type]
    if (fixed !== undefined && length !== fixed) return { refused: `field ${type} has ${length} words` }
    if (fixed !== undefined || [13, 6, 24, 5].includes(type)) {
      if (fields.has(type)) return { refused: `field ${type} twice` }
      fields.set(type, data)
    }
  }
  if (!fields.has(1) || !fields.has(16)) return { refused: 'no payment hash or secret' }
  if (fields.has(13) === fields.has(23)) return { refused: 'description' }
  if (fields.has(5)) {
    const features = fields.get(5)
    for (let place = 0; place < features.length; place++) {
      for (let bit = 0; bit < 5; bit++) {
        const index = place * 5 + bit
        if (((features[features.length - 1 - place] >> bit) & 1) === 1 && index % 2 === 0 && !FEATURES_WE_KNOW.has(index)) return { refused: `feature ${index}` }
      }
    }
  }
  const bytesOf = (type) => (fields.has(type) ? toBytes(fields.get(type), false) : undefined)
  if ([1, 16, 23, 19, 13].some((type) => bytesOf(type) === null)) return { refused: 'padding' }
  let description
  if (fields.has(13)) {
    try { description = new TextDecoder('utf-8', { fatal: true }).decode(bytesOf(13)) } catch { return { refused: 'description is not UTF-8' } }
  }
  const signature = toBytes(decoded.words.slice(-104), false)
  const digest = sha256(Buffer.concat([Buffer.from(decoded.prefix), toBytes(body, true)]))
  const r = int(signature.subarray(0, 32))
  const s = int(signature.subarray(32, 64))
  let payee
  if (fields.has(19)) {
    payee = bytesOf(19)
    if (!verifies(payee, digest, r, s, true)) return { refused: 'signature does not verify for n' }
  } else {
    const point = recover(digest, r, s, signature[64])
    if (point === null) return { refused: 'signature does not recover' }
    payee = compress(point)
  }
  return {
    hrp: decoded.prefix,
    amountMsat: head.amountMsat,
    timestamp: Number(numeric(body.slice(0, 7))),
    expirySeconds: fields.has(6) ? Number(numeric(fields.get(6))) : 3600,
    minFinalCltvExpiryDelta: fields.has(24) ? Number(numeric(fields.get(24))) : 18,
    paymentHash: hex(bytesOf(1)),
    paymentSecret: hex(bytesOf(16)),
    payee: hex(payee),
    description,
    descriptionHash: fields.has(23) ? hex(bytesOf(23)) : undefined,
    signedHash: hex(digest)
  }
}

/** Verifies every row of the table; returns the failures, the number of rows checked and a summary line. */
export function verify (table = JSON.parse(readFileSync(TABLE, 'utf8'))) {
  const failures = []
  for (const row of table.valid) {
    const read = readInvoice(row.invoice)
    if (read.refused !== undefined) { failures.push(`${row.id}: refused (${read.refused})`); continue }
    const expected = {
      hrp: row.hrp,
      amountMsat: row.amountMsat === null ? null : BigInt(row.amountMsat),
      timestamp: row.timestamp,
      expirySeconds: row.expirySeconds,
      minFinalCltvExpiryDelta: row.minFinalCltvExpiryDelta,
      paymentHash: row.paymentHash,
      paymentSecret: row.paymentSecret,
      description: row.description,
      descriptionHash: row.descriptionHash,
      ...(row.payee === null ? {} : { payee: row.payee }),
      ...(row.signedHash === undefined ? {} : { signedHash: row.signedHash })
    }
    for (const [key, value] of Object.entries(expected)) if (read[key] !== value) failures.push(`${row.id}: ${key} is ${String(read[key])}, the table says ${String(value)}`)
    if (row.descriptionPreimage !== undefined && hex(sha256(Buffer.from(row.descriptionPreimage))) !== row.descriptionHash) failures.push(`${row.id}: the description hash is not the SHA-256 of its text`)
  }
  for (const row of table.invalid) {
    const read = readInvoice(row.invoice)
    if (read.refused === undefined) failures.push(`${row.id} (${row.reason}) was accepted`)
  }
  for (const row of table.amounts) {
    const read = readPrefix(row.hrp)
    if (read === null || read.network !== row.network || read.amountMsat !== (row.amountMsat === null ? null : BigInt(row.amountMsat))) failures.push(`${row.hrp}: read as ${JSON.stringify(read, (_, value) => (typeof value === 'bigint' ? String(value) : value))}`)
  }
  for (const row of table.badAmounts) if (readPrefix(row.hrp) !== null) failures.push(`${row.hrp} (${row.reason}) was accepted`)
  const counts = { valid: table.valid.length, invalid: table.invalid.length, amounts: table.amounts.length, badAmounts: table.badAmounts.length }
  for (const [kind, floor] of Object.entries(FLOORS)) if (counts[kind] < floor) failures.push(`${kind}: ${counts[kind]} rows, below the floor of ${floor}`)
  const rows = Object.values(counts).reduce((sum, count) => sum + count, 0)
  return { failures, rows, summary: `${counts.valid} invoices, ${counts.invalid} refused, ${counts.amounts + counts.badAmounts} prefixes` }
}
