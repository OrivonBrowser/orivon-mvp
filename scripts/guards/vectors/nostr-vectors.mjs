// Independently recomputes every row of src/standards/coins/nostr-0-1.vectors.json and of nip44.vectors.json with node:crypto
// (OpenSSL's curve arithmetic) and BigInt only.
//
// A VERIFIER, NOT A GENERATOR: no mode writes a table. The NIP-44 file is the one the standard publishes, byte for
// byte, pinned by the checksum the standard prints. The wallet code (noble and scure) is checked against the same
// rows by its own test; agreement of two stacks is the point. vectors.mjs refuses this file, and every file it
// imports, if one imports anything but node:* and a file of this folder.
//
// Everything here is transcribed from the specifications (NIP-01, NIP-06, NIP-19, NIP-44, BIP-173, BIP-340), never
// from the wallet code.

import { createCipheriv, createECDH, createHash, createHmac } from 'node:crypto'
import { readFileSync } from 'node:fs'

const TABLE = new URL('../../../src/standards/coins/nostr-0-1.vectors.json', import.meta.url)
const NIP44 = new URL('../../../src/packages/coin-lib/nostr/nip44.vectors.json', import.meta.url)
const NIP44_SHA256 = '269ed0f69e4c192512cc779e78c555090cebc7c785b609e338a62afc3ce25040'

/** Rows each part must keep. Raise them when rows are added; never lower them. */
export const FLOORS = { conversationKeys: 35, messageKeys: 32, paddedLengths: 24, encryptions: 10, longMessages: 3, invalid: 24, keys: 2, npubs: 4, events: 7 }
export const MINIMUM = Object.values(FLOORS).reduce((total, floor) => total + floor, 0)

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n

const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const hmac = (key, ...parts) => createHmac('sha256', key).update(Buffer.concat(parts)).digest()
const hex = (text) => Buffer.from(text, 'hex')
const int = (bytes) => BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`)
const bytes32 = (value) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const mod = (value, modulus) => ((value % modulus) + modulus) % modulus

/** The point of a scalar by OpenSSL's multiplication: x and y as numbers. */
function pointOf (scalar) {
  const ecdh = createECDH('secp256k1')
  ecdh.setPrivateKey(scalar)
  const point = ecdh.getPublicKey(null, 'uncompressed')
  return [int(point.subarray(1, 33)), int(point.subarray(33))]
}

const taggedHash = (tag, ...parts) => sha256(sha256(Buffer.from(tag)), sha256(Buffer.from(tag)), ...parts)

/** BIP-340 signing, as the specification's reference code; the two points come from OpenSSL. */
function schnorrSign (message, secretKey, auxRand) {
  const d0 = int(secretKey)
  const point = pointOf(secretKey)
  const d = point[1] % 2n === 0n ? d0 : N - d0
  const mask = taggedHash('BIP0340/aux', auxRand)
  const t = Buffer.from(bytes32(d).map((byte, i) => byte ^ mask[i]))
  const k0 = mod(int(taggedHash('BIP0340/nonce', t, bytes32(point[0]), message)), N)
  const r = pointOf(bytes32(k0))
  const k = r[1] % 2n === 0n ? k0 : N - k0
  const e = mod(int(taggedHash('BIP0340/challenge', bytes32(r[0]), bytes32(point[0]), message)), N)
  return Buffer.concat([bytes32(r[0]), bytes32(mod(k + e * d, N))])
}

const xOnly = (secretKey) => {
  const ecdh = createECDH('secp256k1')
  ecdh.setPrivateKey(secretKey)
  return ecdh.getPublicKey(null, 'compressed').subarray(1)
}

// bech32 (BIP-173), the original constant.
const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
function polymod (values) {
  const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let chk = 1
  for (const value of values) {
    const top = chk >>> 25
    chk = ((chk & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) chk ^= generator[i]
  }
  return chk
}
const expandHrp = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >>> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]

function toWords (bytes) {
  let value = int(bytes)
  const count = Math.ceil((bytes.length * 8) / 5)
  value <<= BigInt(count * 5 - bytes.length * 8)
  return Array.from({ length: count }, (_, i) => Number((value >> BigInt(5 * (count - 1 - i))) & 31n))
}

function bech32Encode (hrp, bytes) {
  const words = toWords(bytes)
  const mod = polymod([...expandHrp(hrp), ...words, 0, 0, 0, 0, 0, 0]) ^ 1
  const checksum = Array.from({ length: 6 }, (_, i) => (mod >>> (5 * (5 - i))) & 31)
  return `${hrp}1${[...words, ...checksum].map((word) => CHARSET[word]).join('')}`
}

function bech32Decode (text) {
  const at = text.lastIndexOf('1')
  const hrp = text.slice(0, at)
  const words = [...text.slice(at + 1)].map((c) => CHARSET.indexOf(c))
  if (words.includes(-1) || polymod([...expandHrp(hrp), ...words]) !== 1) return null
  let value = 0n
  for (const word of words.slice(0, -6)) value = (value << 5n) | BigInt(word)
  const bits = (words.length - 6) * 5
  const extra = bits % 8
  return { hrp, bytes: bytes32(value >> BigInt(extra)).subarray(32 - Math.floor(bits / 8)) }
}

// NIP-44 version 2.
function conversationKey (secretKey, publicKey) {
  const ecdh = createECDH('secp256k1')
  ecdh.setPrivateKey(secretKey)
  return hmac(Buffer.from('nip44-v2'), ecdh.computeSecret(Buffer.concat([Buffer.from([2]), publicKey])))
}

function messageKeys (key, nonce) {
  let block = Buffer.alloc(0)
  const blocks = []
  for (let counter = 1; counter <= 3; counter += 1) {
    block = hmac(key, block, nonce, Buffer.from([counter]))
    blocks.push(block)
  }
  const okm = Buffer.concat(blocks).subarray(0, 76)
  return { chachaKey: okm.subarray(0, 32), chachaNonce: okm.subarray(32, 44), hmacKey: okm.subarray(44, 76) }
}

function paddedLength (length) {
  if (length <= 32) return 32
  let nextPower = 1
  while (nextPower < length) nextPower *= 2
  const chunk = nextPower <= 256 ? 32 : nextPower / 8
  return chunk * (Math.floor((length - 1) / chunk) + 1)
}

const chacha = (keys, data) => createCipheriv('chacha20', keys.chachaKey, Buffer.concat([Buffer.alloc(4), keys.chachaNonce])).update(data)

function encrypt (plaintext, key, nonce) {
  const text = Buffer.from(plaintext, 'utf8')
  if (text.length < 1 || text.length > 65535) throw new Error('bad length')
  const keys = messageKeys(key, nonce)
  const prefix = Buffer.alloc(2)
  prefix.writeUInt16BE(text.length)
  const padded = Buffer.concat([prefix, text, Buffer.alloc(paddedLength(text.length) - text.length)])
  const ciphertext = chacha(keys, padded)
  return Buffer.concat([Buffer.from([2]), nonce, ciphertext, hmac(keys.hmacKey, nonce, ciphertext)]).toString('base64')
}

function decrypt (payload, key) {
  if (payload[0] === '#') throw new Error('unknown version')
  if (payload.length < 132 || payload.length > 87472) throw new Error('bad length')
  const data = Buffer.from(payload, 'base64')
  if (data.toString('base64') !== payload) throw new Error('invalid base64')
  if (data.length < 99 || data.length > 65603) throw new Error('bad length')
  if (data[0] !== 2) throw new Error('unknown version')
  const nonce = data.subarray(1, 33)
  const ciphertext = data.subarray(33, data.length - 32)
  const keys = messageKeys(key, nonce)
  if (!hmac(keys.hmacKey, nonce, ciphertext).equals(data.subarray(data.length - 32))) throw new Error('invalid MAC')
  const padded = chacha(keys, ciphertext)
  const length = padded.readUInt16BE(0)
  const text = padded.subarray(2, 2 + length)
  if (length === 0 || text.length !== length || padded.length !== 2 + paddedLength(length)) throw new Error('invalid padding')
  return text.toString('utf8')
}

const throws = (run) => {
  try {
    run()
  } catch {
    return true
  }
  return false
}

function checkNip44 (failures, bytes) {
  if (sha256(bytes).toString('hex') !== NIP44_SHA256) failures.push('nip44.vectors.json is not the file the standard publishes: its checksum is different')
  const { v2 } = JSON.parse(bytes.toString('utf8'))
  const rows = { conversationKeys: 0, messageKeys: 0, paddedLengths: 0, encryptions: 0, longMessages: 0, invalid: 0 }
  for (const row of v2.valid.get_conversation_key) {
    rows.conversationKeys += 1
    if (conversationKey(hex(row.sec1), hex(row.pub2)).toString('hex') !== row.conversation_key) failures.push(`conversation key of ${row.sec1}`)
  }
  for (const row of v2.valid.get_message_keys.keys) {
    rows.messageKeys += 1
    const keys = messageKeys(hex(v2.valid.get_message_keys.conversation_key), hex(row.nonce))
    if (keys.chachaKey.toString('hex') !== row.chacha_key || keys.chachaNonce.toString('hex') !== row.chacha_nonce || keys.hmacKey.toString('hex') !== row.hmac_key) failures.push(`message keys of ${row.nonce}`)
  }
  for (const [length, padded] of v2.valid.calc_padded_len) {
    rows.paddedLengths += 1
    if (paddedLength(length) !== padded) failures.push(`padded length of ${length}`)
  }
  for (const row of v2.valid.encrypt_decrypt) {
    rows.encryptions += 1
    const key = hex(row.conversation_key)
    if (conversationKey(hex(row.sec1), xOnly(hex(row.sec2))).toString('hex') !== row.conversation_key) failures.push(`pair key of ${row.sec1}`)
    if (encrypt(row.plaintext, key, hex(row.nonce)) !== row.payload) failures.push(`payload of ${row.payload.slice(0, 16)}`)
    if (decrypt(row.payload, key) !== row.plaintext) failures.push(`plaintext of ${row.payload.slice(0, 16)}`)
  }
  for (const row of v2.valid.encrypt_decrypt_long_msg) {
    rows.longMessages += 1
    const plaintext = row.pattern.repeat(row.repeat)
    const payload = encrypt(plaintext, hex(row.conversation_key), hex(row.nonce))
    if (sha256(Buffer.from(plaintext)).toString('hex') !== row.plaintext_sha256) failures.push('long plaintext checksum')
    if (sha256(Buffer.from(payload)).toString('hex') !== row.payload_sha256) failures.push('long payload checksum')
  }
  for (const length of v2.invalid.encrypt_msg_lengths) {
    rows.invalid += 1
    if (!throws(() => encrypt('a'.repeat(length), Buffer.alloc(32, 1), Buffer.alloc(32, 2)))) failures.push(`encrypted a text of ${length} bytes`)
  }
  for (const row of v2.invalid.get_conversation_key) {
    rows.invalid += 1
    if (!throws(() => conversationKey(hex(row.sec1), hex(row.pub2)))) failures.push(`accepted a conversation key: ${row.note}`)
  }
  for (const row of v2.invalid.decrypt) {
    rows.invalid += 1
    if (!throws(() => decrypt(row.payload, hex(row.conversation_key)))) failures.push(`decrypted a payload: ${row.note}`)
  }
  return rows
}

/** A string as NIP-01 serializes it: the seven escapes, every other character verbatim. */
function nostrString (text) {
  const escapes = { '\n': '\\n', '"': '\\"', '\\': '\\\\', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f' }
  return `"${[...text].map((c) => escapes[c] ?? c).join('')}"`
}

function checkEvent (row, failures) {
  const secret = hex(row.secretKey)
  const pubkey = xOnly(secret).toString('hex')
  const serialized = `[0,"${row.pubkey}",${row.created_at},${row.kind},[${row.tags.map((tag) => `[${tag.map(nostrString).join(',')}]`).join(',')}],${nostrString(row.content)}]`
  if (pubkey !== row.pubkey) failures.push(`event ${row.id}: the public key is not the key of the secret`)
  if (serialized !== row.serialized) failures.push(`event ${row.id}: the serialization differs`)
  const id = sha256(Buffer.from(row.serialized, 'utf8'))
  if (id.toString('hex') !== row.id) failures.push(`event ${row.id}: the id differs`)
  const signature = schnorrSign(id, secret, hex(row.auxRand))
  // Signing is deterministic for an auxiliary randomness, so the row's signature is reproduced rather than only verified.
  if (signature.toString('hex') !== row.sig) failures.push(`event ${row.id}: the signature differs`)
}

/**
 * Recomputes every row. The tables are the published ones unless a test hands in others: the parsed
 * nostr-0-1.vectors.json, and the bytes of the NIP-44 file.
 */
export function verify (table = JSON.parse(readFileSync(TABLE, 'utf8')), nip44Bytes = readFileSync(NIP44)) {
  const failures = []
  const nip44 = checkNip44(failures, nip44Bytes)
  let keys = 0
  for (const row of table.nip06) {
    keys += 1
    if (xOnly(hex(row.privateKey)).toString('hex') !== row.xOnlyPublicKey) failures.push(`${row.source}: the public key is not the key of the secret`)
  }
  let npubs = 0
  for (const row of [...table.nip06.map((entry) => ({ source: entry.source, hex: entry.xOnlyPublicKey, npub: entry.npub })), ...table.nip19]) {
    npubs += 1
    if (bech32Encode('npub', hex(row.hex)) !== row.npub) failures.push(`${row.source}: the npub differs`)
    const decoded = bech32Decode(row.npub)
    if (decoded === null || decoded.hrp !== 'npub' || decoded.bytes.toString('hex') !== row.hex) failures.push(`${row.source}: the npub does not decode to the key`)
  }
  for (const row of table.events) checkEvent(row, failures)
  const counts = { ...nip44, keys, npubs, events: table.events.length }
  for (const [name, floor] of Object.entries(FLOORS)) {
    if (counts[name] < floor) failures.push(`${name}: ${counts[name]} rows, below the floor of ${floor}`)
  }
  const rows = Object.values(counts).reduce((total, count) => total + count, 0)
  return { failures, rows, summary: `${rows} rows: NIP-44 v2, NIP-06 and NIP-19 keys, NIP-01 events with BIP-340 signatures` }
}
