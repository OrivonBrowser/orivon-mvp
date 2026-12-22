// The Ethereum pieces the fixture Crypto `Test Ethereum` needs, written on BigInt with nothing imported: Keccak-256, the EIP-55 spelling of an address, the point of a compressed
// secp256k1 key, and RLP. It is slow and not constant-time; a fixture that holds no key needs neither. Everything is on `window.fixtureEthereum`.
(() => {
const MASK = (1n << 64n) - 1n
const rotl = (value, by) => by === 0 ? value : ((value << BigInt(by)) | (value >> BigInt(64 - by))) & MASK

// The round constants and the rotations of Keccak-f[1600], derived as the specification derives them.
const ROUND_CONSTANTS = (() => {
  let register = 1
  const next = () => { const out = register & 1; register <<= 1; if (register & 0x100) register ^= 0x171; return out }
  return Array.from({ length: 24 }, () => {
    let constant = 0n
    for (let j = 0; j < 7; j += 1) if (next() === 1) constant |= 1n << BigInt((1 << j) - 1)
    return constant
  })
})()
const ROTATIONS = (() => {
  const offsets = new Array(25).fill(0)
  let [x, y] = [1, 0]
  for (let t = 0; t < 24; t += 1) {
    offsets[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64
    ;[x, y] = [y, (2 * x + 3 * y) % 5]
  }
  return offsets
})()

function permute (state) {
  for (const constant of ROUND_CONSTANTS) {
    const columns = [0, 1, 2, 3, 4].map((x) => state[x] ^ state[x + 5] ^ state[x + 10] ^ state[x + 15] ^ state[x + 20])
    for (let x = 0; x < 5; x += 1) {
      const mixed = columns[(x + 4) % 5] ^ rotl(columns[(x + 1) % 5], 1)
      for (let y = 0; y < 5; y += 1) state[x + 5 * y] ^= mixed
    }
    const moved = new Array(25)
    for (let x = 0; x < 5; x += 1) for (let y = 0; y < 5; y += 1) moved[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(state[x + 5 * y], ROTATIONS[x + 5 * y])
    for (let x = 0; x < 5; x += 1) for (let y = 0; y < 5; y += 1) state[x + 5 * y] = moved[x + 5 * y] ^ ((~moved[((x + 1) % 5) + 5 * y] & MASK) & moved[((x + 2) % 5) + 5 * y])
    state[0] ^= constant
  }
}

/** Keccak-256 (the padding Ethereum uses, not SHA3's) of `bytes`. */
function keccak256 (bytes) {
  const RATE = 136
  const padded = new Uint8Array(Math.ceil((bytes.length + 1) / RATE) * RATE)
  padded.set(bytes)
  padded[bytes.length] ^= 0x01
  padded[padded.length - 1] ^= 0x80
  const state = new Array(25).fill(0n)
  for (let offset = 0; offset < padded.length; offset += RATE) {
    for (let lane = 0; lane < RATE / 8; lane += 1) {
      let word = 0n
      for (let i = 7; i >= 0; i -= 1) word = (word << 8n) | BigInt(padded[offset + lane * 8 + i])
      state[lane] ^= word
    }
    permute(state)
  }
  const out = new Uint8Array(32)
  for (let i = 0; i < 32; i += 1) out[i] = Number((state[i >> 3] >> BigInt(8 * (i & 7))) & 0xffn)
  return out
}

const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const bytesOfHex = (text) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length } return out }
const integerOf = (bytes) => bytes.length === 0 ? 0n : BigInt(`0x${hex(bytes)}`)

/** The EIP-55 spelling of a 20-byte address. */
function checksum (address) {
  const lower = hex(address)
  const hash = hex(keccak256(new TextEncoder().encode(lower)))
  return `0x${Array.from(lower, (char, i) => parseInt(hash[i], 16) >= 8 ? char.toUpperCase() : char).join('')}`
}

/** The 20 bytes of `text` (0x and 40 digits; a mixed-case spelling must carry its own checksum), or null. */
function parseAddress (text) {
  if (typeof text !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(text)) return null
  const digits = text.slice(2)
  const address = bytesOfHex(digits.toLowerCase())
  const mixed = digits !== digits.toLowerCase() && digits !== digits.toUpperCase()
  return mixed && checksum(address) !== text ? null : address
}

const P = 2n ** 256n - 2n ** 32n - 977n
function power (base, exponent, modulus) {
  let result = 1n
  for (let b = base % modulus, e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % modulus
    b = (b * b) % modulus
  }
  return result
}

/** The point of a secp256k1 public key, compressed (33 bytes) or not (65), or null when the bytes are no point of the curve. */
function pointOfKey (publicKey) {
  if (!(publicKey instanceof Uint8Array)) return null
  let x
  let y
  if (publicKey.length === 33 && (publicKey[0] === 2 || publicKey[0] === 3)) {
    x = integerOf(publicKey.slice(1))
    if (x >= P) return null
    const squared = (power(x, 3n, P) + 7n) % P
    y = power(squared, (P + 1n) / 4n, P)
    if ((y * y) % P !== squared) return null
    if (Number(y & 1n) !== (publicKey[0] & 1)) y = P - y
  } else if (publicKey.length === 65 && publicKey[0] === 4) {
    x = integerOf(publicKey.slice(1, 33))
    y = integerOf(publicKey.slice(33))
    if (x >= P || y >= P || (y * y) % P !== (power(x, 3n, P) + 7n) % P) return null
  } else {
    return null
  }
  return [x, y]
}

/** The address (20 bytes) of a secp256k1 public key, or null when the bytes are no point of the curve. */
function addressOfKey (publicKey) {
  const point = pointOfKey(publicKey)
  if (point === null) return null
  const wide = (value) => bytesOfHex(value.toString(16).padStart(64, '0'))
  return keccak256(concat(wide(point[0]), wide(point[1]))).slice(12)
}

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const mod = (value, by = P) => ((value % by) + by) % by
function add (p, q) {
  if (p === null) return q
  if (q === null) return p
  if (p[0] === q[0] && mod(p[1] + q[1]) === 0n) return null
  const slope = p[0] === q[0] ? mod(3n * p[0] * p[0] * power(2n * p[1], P - 2n, P)) : mod((q[1] - p[1]) * power(mod(q[0] - p[0]), P - 2n, P))
  const x = mod(slope * slope - p[0] - q[0])
  return [x, mod(slope * (p[0] - x) - p[1])]
}
function multiply (scalar, point) {
  let result = null
  for (let k = scalar, base = point; k > 0n; k >>= 1n) { if (k & 1n) result = add(result, base); base = add(base, base) }
  return result
}

/** Whether `signature` (r, s and the recovery id, 65 bytes) is the signature of `digest` by `publicKey`. */
function signedBy (digest, signature, publicKey) {
  const key = pointOfKey(publicKey)
  if (key === null || !(signature instanceof Uint8Array) || signature.length !== 65) return false
  const r = integerOf(signature.slice(0, 32))
  const s = integerOf(signature.slice(32, 64))
  const recovery = signature[64] >= 27 ? signature[64] - 27 : signature[64]
  if (r === 0n || r >= N || s === 0n || s >= N) return false
  const inverse = power(s, N - 2n, N)
  const point = add(multiply(mod(integerOf(digest) * inverse, N), G), multiply(mod(r * inverse, N), key))
  return point !== null && point[0] === r && Number(point[1] & 1n) === recovery
}

/** The bytes of a non-negative integer with no leading zero (none for zero), as RLP writes one. */
function bytesOfInteger (value) {
  if (value === 0n) return new Uint8Array()
  const text = value.toString(16)
  return bytesOfHex(text.length % 2 === 1 ? `0${text}` : text)
}

function lengthPrefix (offset, length) {
  if (length < 56) return Uint8Array.of(offset + length)
  const size = bytesOfInteger(BigInt(length))
  return concat(Uint8Array.of(offset + 55 + size.length), size)
}

/** RLP of `item`: bytes, or a list of items. */
function rlp (item) {
  if (Array.isArray(item)) {
    const body = concat(...item.map(rlp))
    return concat(lengthPrefix(0xc0, body.length), body)
  }
  return item.length === 1 && item[0] < 0x80 ? item : concat(lengthPrefix(0x80, item.length), item)
}

/** The item `bytes` holds as RLP (bytes, or a list of items), or null when it is not exactly one well-formed item. */
function unrlp (bytes) {
  const read = (at) => {
    const first = bytes[at]
    if (first === undefined) return null
    const span = (offset, from, size, list) => {
      const end = from + size
      if (end > bytes.length) return null
      if (!list) return { item: bytes.slice(from, end), end }
      const items = []
      for (let cursor = from; cursor < end;) {
        const found = read(cursor)
        if (found === null || found.end > end) return null
        items.push(found.item)
        cursor = found.end
      }
      return { item: items, end }
    }
    if (first < 0x80) return { item: bytes.slice(at, at + 1), end: at + 1 }
    const list = first >= 0xc0
    const base = list ? 0xc0 : 0x80
    if (first <= base + 55) return span(first, at + 1, first - base, list)
    const width = first - base - 55
    if (at + 1 + width > bytes.length) return null
    return span(first, at + 1 + width, Number(integerOf(bytes.slice(at + 1, at + 1 + width))), list)
  }
  const found = read(0)
  return found === null || found.end !== bytes.length ? null : found.item
}

window.fixtureEthereum = { addressOfKey, bytesOfHex, bytesOfInteger, checksum, concat, hex, integerOf, keccak256, parseAddress, rlp, signedBy, unrlp }
})()
