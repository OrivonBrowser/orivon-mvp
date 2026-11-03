// What the Ledger Ethereum app is asked, as bytes: addresses, transactions, personal messages and EIP-712 typed data hashed on the
// host (the device then shows the two hashes, which it calls blind signing). Written for this fixture alone, with its own Keccak-256,
// so nothing is imported. `ledgerEth(transport)` takes the object `openTransport` returns, or any `{ exchange }` with the same shape.
import { LedgerError, splitResponse } from './ledger-hid.js'

const CLA = 0xe0
const INS = { address: 0x02, transaction: 0x04, configuration: 0x06, personal: 0x08, typedHashes: 0x0c }
const FIRST = 0x00
const MORE = 0x80
/** The most data one APDU carries to the Ethereum app, counting the path of the first. */
const CHUNK = 150
const OK = 0x9000
const STATUS_WORDS = new Map([
  [0x6985, 'rejected'], [0x6a80, 'blind'],
  [0x6e00, 'no-app'], [0x6d00, 'no-app'], [0x6e01, 'no-app'], [0x6511, 'no-app'],
  [0x5515, 'locked'], [0x6b0c, 'locked'], [0x6faa, 'locked'], [0x6982, 'locked']
])

/** What the panel and the add page say for each word of a `LedgerError`. */
export const WORDS = Object.freeze({
  'no-device': 'Connect your Ledger with its USB cable.',
  locked: 'Unlock your Ledger, then try again.',
  'no-app': 'Open the Ethereum app on your Ledger.',
  rejected: 'You rejected this on your Ledger.',
  blind: 'Turn on Blind signing in the Ethereum app settings, then try again.',
  'other-device': 'This is not the Ledger this account was added from.',
  unsupported: 'Your Ledger cannot sign this.'
})

export const describeWord = (word) => WORDS[word] ?? 'Your Ledger did not answer as expected.'

const utf8 = (text) => new TextEncoder().encode(text)
const hexBytes = (hex) => Uint8Array.from(hex.slice(2).match(/../g) ?? [], (pair) => parseInt(pair, 16))
export const toHex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

function concat (parts) {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

// --- Keccak-256 (the original padding, as Ethereum uses it), on 64-bit lanes held as BigInt ----------------------------------

const MASK = (1n << 64n) - 1n
const ROUND_CONSTANTS = []
const ROTATIONS = []
const LANE_ORDER = []
for (let round = 0, register = 1n, x = 1, y = 0; round < 24; round++) {
  ;[x, y] = [y, (2 * x + 3 * y) % 5]
  LANE_ORDER.push(5 * y + x)
  ROTATIONS.push((((round + 1) * (round + 2)) / 2) % 64)
  let constant = 0n
  for (let bit = 0; bit < 7; bit++) {
    register = ((register << 1n) ^ ((register >> 7n) * 0x71n)) % 256n
    if ((register & 2n) !== 0n) constant ^= 1n << ((1n << BigInt(bit)) - 1n)
  }
  ROUND_CONSTANTS.push(constant)
}
const rotl = (lane, by) => by === 0 ? lane : ((lane << BigInt(by)) | (lane >> BigInt(64 - by))) & MASK

function permute (s) {
  const columns = new Array(5)
  for (let round = 0; round < 24; round++) {
    for (let x = 0; x < 5; x++) columns[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20]
    for (let x = 0; x < 5; x++) {
      const mixed = columns[(x + 4) % 5] ^ rotl(columns[(x + 1) % 5], 1)
      for (let y = 0; y < 25; y += 5) s[y + x] ^= mixed
    }
    let carried = s[1]
    for (let step = 0; step < 24; step++) {
      const at = LANE_ORDER[step]
      const next = s[at]
      s[at] = rotl(carried, ROTATIONS[step])
      carried = next
    }
    for (let y = 0; y < 25; y += 5) {
      for (let x = 0; x < 5; x++) columns[x] = s[y + x]
      for (let x = 0; x < 5; x++) s[y + x] ^= (~columns[(x + 1) % 5] & MASK) & columns[(x + 2) % 5]
    }
    s[0] ^= ROUND_CONSTANTS[round]
  }
}

export function keccak256 (input) {
  const rate = 136
  const padded = new Uint8Array(Math.ceil((input.length + 1) / rate) * rate)
  padded.set(input)
  padded[input.length] ^= 0x01
  padded[padded.length - 1] ^= 0x80
  const s = new Array(25).fill(0n)
  for (let block = 0; block < padded.length; block += rate) {
    for (let lane = 0; lane < rate / 8; lane++) {
      let word = 0n
      for (let byte = 7; byte >= 0; byte--) word = (word << 8n) | BigInt(padded[block + 8 * lane + byte])
      s[lane] ^= word
    }
    permute(s)
  }
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i++) out[i] = Number((s[i >> 3] >> BigInt(8 * (i & 7))) & 0xffn)
  return out
}

/** The EIP-55 spelling of an address of 40 hexadecimal digits. */
export function checksumAddress (digits) {
  const lower = digits.toLowerCase()
  const hash = keccak256(utf8(lower))
  return '0x' + Array.from(lower, (char, at) => char >= 'a' && ((hash[at >> 1] >> (at % 2 === 0 ? 4 : 0)) & 15) >= 8 ? char.toUpperCase() : char).join('')
}

/** The 33-byte compressed form of a 65-byte public key the device gives. */
export function compressPublicKey (uncompressed) {
  if (uncompressed.length !== 65 || uncompressed[0] !== 0x04) throw new LedgerError('device', 'a public key that is not uncompressed')
  return concat([Uint8Array.of(2 + (uncompressed[64] & 1)), uncompressed.subarray(1, 33)])
}

// --- the recovery id ----------------------------------------------------------------------------------------------------------
// The byte a device calls `v` is spelled one way for a message, another for a legacy transaction with a chain id and another for a typed
// one, and the wallet refuses a signature whose recovery id is not the one that gives the key. So the id is found from the key instead:
// the signature is checked against the key the account was added with, and the id is the parity of the point it comes from.

const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const mod = (a, m = P) => ((a % m) + m) % m

function inverse (a, m = P) {
  let [low, high, lm, hm] = [mod(a, m), m, 1n, 0n]
  while (low > 1n) {
    const ratio = high / low
    ;[lm, hm, low, high] = [hm - lm * ratio, lm, high - low * ratio, low]
  }
  return mod(lm, m)
}

function add (p, q) {
  if (p === null) return q
  if (q === null) return p
  const [x1, y1] = p
  const [x2, y2] = q
  if (x1 === x2 && mod(y1 + y2) === 0n) return null
  const slope = x1 === x2 ? mod(3n * x1 * x1 * inverse(2n * y1)) : mod((y2 - y1) * inverse(x2 - x1))
  const x3 = mod(slope * slope - x1 - x2)
  return [x3, mod(slope * (x1 - x3) - y1)]
}

function multiply (k, point) {
  let result = null
  let addend = point
  for (let n = k; n > 0n; n >>= 1n) {
    if ((n & 1n) === 1n) result = add(result, addend)
    addend = add(addend, addend)
  }
  return result
}

function squareRoot (value) {
  let result = 1n
  let base = value
  for (let exponent = (P + 1n) / 4n; exponent > 0n; exponent >>= 1n, base = mod(base * base)) if ((exponent & 1n) === 1n) result = mod(result * base)
  return result
}

const toInt = (bytes) => BigInt('0x' + (toHex(bytes) || '0'))
const fromInt = (number) => hexBytes('0x' + number.toString(16).padStart(64, '0'))

/**
 * The 65 bytes an Account answers (r, s with s in the low half, and the recovery id) for a signature the device made over `digest` with the
 * key `publicKey` (33 bytes, compressed). Slow and not constant-time, like the rest of this file's arithmetic. Throws when the signature is not that key's.
 */
export function recoveredSignature ({ r, s }, digest, publicKey) {
  const wrong = () => new LedgerError('device', 'a signature that is not of the account\'s key')
  const rInt = toInt(r)
  const sInt = toInt(s) * 2n > N ? N - toInt(s) : toInt(s)
  if (rInt === 0n || rInt >= N || sInt === 0n || publicKey.length !== 33) throw wrong()
  const x = toInt(publicKey.subarray(1))
  const root = squareRoot(mod(x * x * x + 7n))
  if (mod(root * root) !== mod(x * x * x + 7n)) throw wrong()
  const key = [x, (root & 1n) === BigInt(publicKey[0] & 1) ? root : P - root]
  const inverseS = inverse(sInt, N)
  const point = add(multiply(mod(toInt(digest) * inverseS, N), G), multiply(mod(rInt * inverseS, N), key))
  if (point === null || mod(point[0], N) !== rInt) throw wrong()
  return concat([fromInt(rInt), fromInt(sInt), Uint8Array.of(Number(point[1] & 1n))])
}

/** Keccak-256 of the EIP-191 message: the prefix, the length in decimal, the bytes. */
export const personalMessageDigest = (message) => keccak256(concat([utf8(`\x19Ethereum Signed Message:\n${String(message.length)}`), message]))

/** A derivation path as the Ethereum app takes it: the number of parts, then each as four bytes with the hardened bit. */
export function pathBytes (path) {
  const parts = /^m(\/\d{1,10}'?)+$/.test(path) ? path.slice(2).split('/') : []
  if (parts.length === 0 || parts.length > 10) throw new LedgerError('unsupported', 'a path the device cannot take')
  const out = new Uint8Array(1 + 4 * parts.length)
  out[0] = parts.length
  parts.forEach((part, at) => {
    const hardened = part.endsWith("'")
    const index = Number(hardened ? part.slice(0, -1) : part)
    if (index >= 0x80000000) throw new LedgerError('unsupported', 'a path index that is too large')
    new DataView(out.buffer).setUint32(1 + 4 * at, hardened ? index + 0x80000000 : index)
  })
  return out
}

// --- EIP-712: the two hashes the device is given ----------------------------------------------------------------------------

const DOMAIN_FIELDS = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address'], ['salt', 'bytes32']]
const MAX_DEPTH = 24
const refuse = (why) => { throw new LedgerError('unsupported', why) }
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const baseOf = (type) => type.replace(/(\[\d*\])+$/, '')

function dependencies (types, primary) {
  const found = new Set()
  const visit = (name) => {
    if (found.has(name)) return
    found.add(name)
    for (const field of types.get(name) ?? []) if (types.has(baseOf(field.type))) visit(baseOf(field.type))
  }
  visit(primary)
  found.delete(primary)
  return [primary, ...[...found].sort()]
}

function encodeInteger (type, match, value) {
  const bits = BigInt(match[2])
  let number
  if (typeof value === 'number' && Number.isSafeInteger(value)) number = BigInt(value)
  else if (typeof value === 'string' && /^-?\d{1,80}$/.test(value)) number = BigInt(value)
  else if (typeof value === 'string' && match[1] === 'u' && /^0x[0-9a-fA-F]{1,64}$/.test(value)) number = BigInt(value)
  else return refuse(`a value that is not a ${type}`)
  const [low, high] = match[1] === 'u' ? [0n, (1n << bits) - 1n] : [-(1n << (bits - 1n)), (1n << (bits - 1n)) - 1n]
  if (bits % 8n !== 0n || bits < 8n || bits > 256n || number < low || number > high) refuse(`a value that does not fit a ${type}`)
  const word = new Uint8Array(32)
  let rest = BigInt.asUintN(256, number)
  for (let at = 31; at >= 0; at--, rest >>= 8n) word[at] = Number(rest & 0xffn)
  return word
}

function encodeAtom (type, value) {
  const word = new Uint8Array(32)
  if (type === 'bool') {
    if (typeof value !== 'boolean') refuse('a bool that is not one')
    word[31] = value ? 1 : 0
    return word
  }
  if (type === 'string') return typeof value === 'string' ? keccak256(utf8(value)) : refuse('a string that is not one')
  if (type === 'address') {
    if (typeof value !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(value)) refuse('an address that is not one')
    word.set(hexBytes(value), 12)
    return word
  }
  if (type === 'bytes' || /^bytes(?:[1-9]|[12][0-9]|3[0-2])$/.test(type)) {
    if (typeof value !== 'string' || !/^0x(?:[0-9a-fA-F]{2})*$/.test(value)) refuse('bytes that are not hexadecimal')
    const bytes = hexBytes(value)
    if (type === 'bytes') return keccak256(bytes)
    if (bytes.length !== Number(type.slice(5))) refuse('bytes of the wrong length')
    word.set(bytes)
    return word
  }
  const match = /^(u?)int([0-9]{1,3})$/.exec(type)
  return match === null ? refuse(`a type this fixture does not hash: ${type}`) : encodeInteger(type, match, value)
}

function encodeValue (types, type, value, depth) {
  if (depth > MAX_DEPTH) refuse('typed data nested too deep')
  const array = /^(.+)\[(\d*)\]$/.exec(type)
  if (array !== null) {
    if (!Array.isArray(value) || (array[2] !== '' && value.length !== Number(array[2]))) refuse('a list of the wrong length')
    return keccak256(concat(value.map((item) => encodeValue(types, array[1], item, depth + 1))))
  }
  return types.has(type) ? hashStruct(types, type, value, depth + 1) : encodeAtom(type, value)
}

function hashStruct (types, name, value, depth) {
  const fields = types.get(name)
  if (fields === undefined || !isObject(value) || depth > MAX_DEPTH) refuse('typed data that is not well formed')
  const encoded = dependencies(types, name).map((member) => `${member}(${types.get(member).map((field) => `${field.type} ${field.name}`).join(',')})`).join('')
  const words = fields.map((field) => Object.hasOwn(value, field.name) ? encodeValue(types, field.type, value[field.name], depth + 1) : refuse(`a message with no ${field.name}`))
  return keccak256(concat([keccak256(utf8(encoded)), ...words]))
}

/** The domain separator and the struct hash of the message of the typed data in `payload` (UTF-8 JSON), as the device is given them. */
export function typedDataHashes (payload) {
  let parsed
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload))
  } catch {
    return refuse('typed data that is not JSON')
  }
  if (!isObject(parsed) || !isObject(parsed.types) || !isObject(parsed.domain) || !isObject(parsed.message) || typeof parsed.primaryType !== 'string') refuse('typed data that is not well formed')
  const types = new Map(Object.entries(parsed.types).map(([name, fields]) => [name, Array.isArray(fields) ? fields.map((field) => ({ name: String(field?.name), type: String(field?.type) })) : refuse('a type with no fields')]))
  if (!types.has('EIP712Domain')) types.set('EIP712Domain', DOMAIN_FIELDS.filter(([name]) => Object.hasOwn(parsed.domain, name)).map(([name, type]) => ({ name, type })))
  if (parsed.primaryType === 'EIP712Domain' || !types.has(parsed.primaryType)) refuse('a primary type that is not defined')
  return { domainSeparator: hashStruct(types, 'EIP712Domain', parsed.domain, 0), messageHash: hashStruct(types, parsed.primaryType, parsed.message, 0) }
}

// --- the Ethereum app ----------------------------------------------------------------------------------------------------------

const uint32 = (number) => Uint8Array.of(number >>> 24, (number >>> 16) & 0xff, (number >>> 8) & 0xff, number & 0xff)

/** The device's answer to a signature: `v`, then `r` and `s` as 32 bytes each. */
function readSignature (data) {
  if (data.length !== 65) throw new LedgerError('device', 'a signature of the wrong length')
  return { v: data[0], r: data.slice(1, 33), s: data.slice(33, 65) }
}

/** The offset in `bytes` of one RLP item's header, and the size of the item with it, or `undefined` when the bytes end first. */
function rlpItem (bytes, at) {
  const head = bytes[at]
  if (head === undefined) return undefined
  if (head < 0x80) return { start: at, end: at + 1 }
  if (head < 0xb8) return { start: at, end: at + 1 + head - 0x80 }
  if (head < 0xc0) return rlpLong(bytes, at, head - 0xb7)
  if (head < 0xf8) return { start: at, end: at + 1 + head - 0xc0 }
  return rlpLong(bytes, at, head - 0xf7)
}

function rlpLong (bytes, at, size) {
  let length = 0
  for (let i = 1; i <= size; i++) length = length * 256 + (bytes[at + i] ?? 0)
  return { start: at, end: at + 1 + size + length }
}

/**
 * Where the chain id (the `v` field) starts in a legacy transaction, or -1 for any other bytes. The app finishes a legacy transaction as one
 * without a chain id when a piece ends exactly there.
 */
export function legacyChainOffset (transaction) {
  if (transaction[0] < 0xc0) return -1
  let at = transaction[0] < 0xf8 ? 1 : 1 + transaction[0] - 0xf7
  for (let item = 0; item < 6 && at !== undefined; item++) at = rlpItem(transaction, at)?.end
  return at ?? -1
}

export function ledgerEth (transport) {
  async function send (ins, p1, data, signal) {
    if (data.length > 255) throw new LedgerError('frame', 'data too long for one APDU')
    const response = await transport.exchange(concat([Uint8Array.of(CLA, ins, p1, 0, data.length), data]), { signal })
    const { data: out, status } = splitResponse(response)
    if (status !== OK) throw new LedgerError(STATUS_WORDS.get(status) ?? 'device', status.toString(16))
    return out
  }

  /**
   * Sends `head` and `body` as the app takes a long input: the first APDU leads with the head, the rest are continuations. `avoid` is an offset
   * of `body` no piece may end at: the app reads a piece that ends there as the end of the transaction.
   */
  async function sendChunked (ins, head, body, signal, avoid = -1) {
    let out = new Uint8Array(0)
    let offset = 0
    for (let first = true; first || offset < body.length; first = false) {
      let room = CHUNK - (first ? head.length : 0)
      if (offset + room === avoid) room--
      const piece = body.subarray(offset, offset + room)
      out = await send(ins, first ? FIRST : MORE, first ? concat([head, piece]) : piece, signal)
      offset += piece.length
    }
    return readSignature(out)
  }

  return {
    /** The key and address at `path`, without showing anything on the device. */
    async getAddress (path, { signal } = {}) {
      const data = await send(INS.address, 0x00, pathBytes(path), signal)
      const keyLength = data[0]
      const digits = new TextDecoder().decode(data.subarray(2 + keyLength, 2 + keyLength + data[1 + keyLength]))
      if (keyLength !== 65 || !/^[0-9a-fA-F]{40}$/.test(digits)) throw new LedgerError('device', 'an address that is not one')
      return { publicKey: compressPublicKey(data.subarray(1, 1 + keyLength)), address: checksumAddress(digits) }
    },
    /** Whether the app allows blind signing, and its version. Needs no one's approval, so it also tells that the app is open. */
    async appConfiguration ({ signal } = {}) {
      const data = await send(INS.configuration, 0x00, new Uint8Array(0), signal)
      if (data.length < 4) throw new LedgerError('device', 'a configuration that is too short')
      return { blindSigning: (data[0] & 1) === 1, version: `${data[1]}.${data[2]}.${data[3]}` }
    },
    /** `transaction`: the unsigned bytes as the network hashes them (a type byte and RLP, or legacy RLP with the chain id). */
    async signTransaction (path, transaction, { signal } = {}) {
      return await sendChunked(INS.transaction, pathBytes(path), transaction, signal, legacyChainOffset(transaction))
    },
    async signPersonalMessage (path, message, { signal } = {}) {
      return await sendChunked(INS.personal, concat([pathBytes(path), uint32(message.length)]), message, signal)
    },
    async signTypedHashes (path, domainSeparator, messageHash, { signal } = {}) {
      return readSignature(await send(INS.typedHashes, 0x00, concat([pathBytes(path), domainSeparator, messageHash]), signal))
    }
  }
}
