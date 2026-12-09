// The Bitcoin pieces the fixture Crypto `Test Bitcoin` needs, written with nothing imported: SHA-256, RIPEMD-160, the spelling of a native segwit and a taproot address (bech32, bech32m and the
// BIP-341 tweak of a key, on BigInt), and the reading of a PSBT: its unsigned transaction, the maps of its inputs and outputs, and the transaction its partial signatures make. It is slow and
// not constant-time; a fixture that holds no key needs neither. Everything is on `window.fixtureBitcoin`.
(() => {
const hex = (bytes) => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
const bytesOfHex = (text) => Uint8Array.from(text.match(/../g) ?? [], (pair) => parseInt(pair, 16))
const concat = (...parts) => { const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0)); let at = 0; for (const part of parts) { out.set(part, at); at += part.length } return out }
const utf8 = (text) => new TextEncoder().encode(text)

const PRIMES = (() => { const found = []; for (let n = 2; found.length < 64; n += 1) if (found.every((prime) => n % prime !== 0)) found.push(n); return found })()
const fraction = (value) => Math.floor((value - Math.floor(value)) * 2 ** 32)
const ROUND_WORDS = PRIMES.map((prime) => fraction(Math.cbrt(prime)))
const START_WORDS = PRIMES.slice(0, 8).map((prime) => fraction(Math.sqrt(prime)))
const rotr = (word, by) => (word >>> by) | (word << (32 - by))

/** SHA-256 of `bytes`. */
function sha256 (bytes) {
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(bytes.length / 2 ** 29))
  view.setUint32(padded.length - 4, (bytes.length << 3) >>> 0)
  const state = START_WORDS.slice()
  const schedule = new Uint32Array(64)
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) schedule[i] = view.getUint32(offset + i * 4)
    for (let i = 16; i < 64; i += 1) {
      const small0 = rotr(schedule[i - 15], 7) ^ rotr(schedule[i - 15], 18) ^ (schedule[i - 15] >>> 3)
      const small1 = rotr(schedule[i - 2], 17) ^ rotr(schedule[i - 2], 19) ^ (schedule[i - 2] >>> 10)
      schedule[i] = schedule[i - 16] + small0 + schedule[i - 7] + small1
    }
    let [a, b, c, d, e, f, g, h] = state
    for (let i = 0; i < 64; i += 1) {
      const first = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + ROUND_WORDS[i] + schedule[i]) | 0
      const second = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0
      h = g; g = f; f = e; e = (d + first) | 0; d = c; c = b; b = a; a = (first + second) | 0
    }
    ;[a, b, c, d, e, f, g, h].forEach((word, i) => { state[i] = (state[i] + word) | 0 })
  }
  const out = new DataView(new ArrayBuffer(32))
  state.forEach((word, i) => out.setUint32(i * 4, word >>> 0))
  return new Uint8Array(out.buffer)
}

const LEFT_WORD = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 7, 4, 13, 1, 10, 6, 15, 3, 12, 0, 9, 5, 2, 14, 11, 8, 3, 10, 14, 4, 9, 15, 8, 1, 2, 7, 0, 6, 13, 11, 5, 12, 1, 9, 11, 10, 0, 8, 12, 4, 13, 3, 7, 15, 14, 5, 6, 2, 4, 0, 5, 9, 7, 12, 2, 10, 14, 1, 3, 8, 11, 6, 15, 13]
const RIGHT_WORD = [5, 14, 7, 0, 9, 2, 11, 4, 13, 6, 15, 8, 1, 10, 3, 12, 6, 11, 3, 7, 0, 13, 5, 10, 14, 15, 8, 12, 4, 9, 1, 2, 15, 5, 1, 3, 7, 14, 6, 9, 11, 8, 12, 2, 10, 0, 4, 13, 8, 6, 4, 1, 3, 11, 15, 0, 5, 12, 2, 13, 9, 7, 10, 14, 12, 15, 10, 4, 1, 5, 8, 7, 6, 2, 13, 14, 0, 3, 9, 11]
const LEFT_SHIFT = [11, 14, 15, 12, 5, 8, 7, 9, 11, 13, 14, 15, 6, 7, 9, 8, 7, 6, 8, 13, 11, 9, 7, 15, 7, 12, 15, 9, 11, 7, 13, 12, 11, 13, 6, 7, 14, 9, 13, 15, 14, 8, 13, 6, 5, 12, 7, 5, 11, 12, 14, 15, 14, 15, 9, 8, 9, 14, 5, 6, 8, 6, 5, 12, 9, 15, 5, 11, 6, 8, 13, 12, 5, 12, 13, 14, 11, 8, 5, 6]
const RIGHT_SHIFT = [8, 9, 9, 11, 13, 15, 15, 5, 7, 7, 8, 11, 14, 14, 12, 6, 9, 13, 15, 7, 12, 8, 9, 11, 7, 7, 12, 7, 6, 15, 13, 11, 9, 7, 15, 11, 8, 6, 6, 14, 12, 13, 5, 14, 13, 13, 7, 5, 15, 5, 8, 11, 14, 14, 6, 14, 6, 9, 12, 9, 12, 5, 15, 8, 8, 5, 12, 9, 12, 5, 14, 6, 8, 13, 6, 5, 15, 13, 11, 11]
const LEFT_ADD = [0, 0x5a827999, 0x6ed9eba1, 0x8f1bbcdc, 0xa953fd4e]
const RIGHT_ADD = [0x50a28be6, 0x5c4dd124, 0x6d703ef3, 0x7a6d76e9, 0]
const rotl = (word, by) => (word << by) | (word >>> (32 - by))
const mixed = (round, x, y, z) => round === 0 ? x ^ y ^ z : round === 1 ? (x & y) | (~x & z) : round === 2 ? (x | ~y) ^ z : round === 3 ? (x & z) | (y & ~z) : x ^ (y | ~z)

/** RIPEMD-160 of `bytes`. */
function ripemd160 (bytes) {
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6)
  padded.set(bytes)
  padded[bytes.length] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, (bytes.length << 3) >>> 0, true)
  view.setUint32(padded.length - 4, Math.floor(bytes.length / 2 ** 29), true)
  let [h0, h1, h2, h3, h4] = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476, 0xc3d2e1f0]
  for (let offset = 0; offset < padded.length; offset += 64) {
    const words = Array.from({ length: 16 }, (_, i) => view.getUint32(offset + i * 4, true))
    let [al, bl, cl, dl, el] = [h0, h1, h2, h3, h4]
    let [ar, br, cr, dr, er] = [h0, h1, h2, h3, h4]
    for (let j = 0; j < 80; j += 1) {
      const round = j >> 4
      let next = (rotl((al + mixed(round, bl, cl, dl) + words[LEFT_WORD[j]] + LEFT_ADD[round]) | 0, LEFT_SHIFT[j]) + el) | 0
      al = el; el = dl; dl = rotl(cl, 10); cl = bl; bl = next
      next = (rotl((ar + mixed(4 - round, br, cr, dr) + words[RIGHT_WORD[j]] + RIGHT_ADD[round]) | 0, RIGHT_SHIFT[j]) + er) | 0
      ar = er; er = dr; dr = rotl(cr, 10); cr = br; br = next
    }
    const next = (h1 + cl + dr) | 0
    h1 = (h2 + dl + er) | 0; h2 = (h3 + el + ar) | 0; h3 = (h4 + al + br) | 0; h4 = (h0 + bl + cr) | 0; h0 = next
  }
  const out = new DataView(new ArrayBuffer(20))
  ;[h0, h1, h2, h3, h4].forEach((word, i) => out.setUint32(i * 4, word >>> 0, true))
  return new Uint8Array(out.buffer)
}

const hash160 = (bytes) => ripemd160(sha256(bytes))
const tagged = (tag, ...parts) => { const head = sha256(utf8(tag)); return sha256(concat(head, head, ...parts)) }

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
const polymod = (values) => {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let check = 1
  for (const value of values) {
    const top = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ value
    for (let i = 0; i < 5; i += 1) if ((top >>> i) & 1) check ^= generators[i]
  }
  return check
}
function wordsOf (bytes) {
  const words = []
  let held = 0
  let bits = 0
  for (const byte of bytes) {
    held = (held << 8) | byte
    bits += 8
    while (bits >= 5) { bits -= 5; words.push((held >> bits) & 31) }
    held &= (1 << bits) - 1
  }
  if (bits > 0) words.push((held << (5 - bits)) & 31)
  return words
}
/** The bech32 (version 0) or bech32m (later versions) address of a witness program. */
function segwitAddress (hrp, version, program) {
  const data = [version, ...wordsOf(program)]
  const head = [...Array.from(hrp, (char) => char.charCodeAt(0) >> 5), 0, ...Array.from(hrp, (char) => char.charCodeAt(0) & 31)]
  const sum = polymod([...head, ...data, 0, 0, 0, 0, 0, 0]) ^ (version === 0 ? 1 : 0x2bc830a3)
  return `${hrp}1${[...data, ...Array.from({ length: 6 }, (_, i) => (sum >>> (5 * (5 - i))) & 31)].map((word) => CHARSET[word]).join('')}`
}

const P = 2n ** 256n - 2n ** 32n - 977n
const N = 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141n
const G = [0x79BE667EF9DCBBAC55A06295CE870B07029BFCDB2DCE28D959F2815B16F81798n, 0x483ADA7726A3C4655DA4FBFC0E1108A8FD17B448A68554199C47D08FFB10D4B8n]
const mod = (a, m = P) => ((a % m) + m) % m
function inverse (a) {
  let [low, high, lm, hm] = [mod(a), P, 1n, 0n]
  while (low > 1n) {
    const ratio = high / low
    ;[lm, hm, low, high] = [hm - lm * ratio, lm, high - low * ratio, low]
  }
  return mod(lm)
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
    if (n & 1n) result = add(result, addend)
    addend = add(addend, addend)
  }
  return result
}
const integerOf = (bytes) => BigInt(`0x${hex(bytes) || '0'}`)
const wide = (value) => bytesOfHex(value.toString(16).padStart(64, '0'))
function power (base, exponent) {
  let result = 1n
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * b) % P
    b = (b * b) % P
  }
  return result
}

/** The x coordinate of the BIP-341 output key for the x-only key `x` with no script tree (BIP-86), or null when `x` is no point of the curve. */
function tweakedKey (x) {
  const xi = integerOf(x)
  if (xi >= P) return null
  const squared = (power(xi, 3n) + 7n) % P
  let y = power(squared, (P + 1n) / 4n)
  if ((y * y) % P !== squared) return null
  if (y & 1n) y = P - y
  const tweak = integerOf(tagged('TapTweak', x))
  if (tweak >= N) return null
  const output = add([xi, y], multiply(tweak, G))
  return output === null ? null : wide(output[0])
}

/** The output script a key pays to: `kind` is `p2wpkh` (a 33-byte compressed key) or `p2tr` (a 32-byte x-only or 33-byte key), or null when the key does not fit. */
function scriptOfKey (publicKey, kind) {
  if (!(publicKey instanceof Uint8Array)) return null
  if (kind === 'p2wpkh') return publicKey.length === 33 && (publicKey[0] === 2 || publicKey[0] === 3) ? concat(Uint8Array.of(0, 20), hash160(publicKey)) : null
  const x = publicKey.length === 32 ? publicKey : publicKey.length === 33 ? publicKey.slice(1) : null
  const output = x === null ? null : tweakedKey(x)
  return output === null ? null : concat(Uint8Array.of(0x51, 0x20), output)
}

const HRP = { mainnet: 'bc', testnet: 'tb', regtest: 'bcrt' }
/** The address of an output script on `network`: native segwit (22 bytes) or taproot (34 bytes), or null for another shape. */
function addressOfScript (script, network) {
  if (script.length === 22 && script[0] === 0 && script[1] === 20) return segwitAddress(HRP[network], 0, script.slice(2))
  if (script.length === 34 && script[0] === 0x51 && script[1] === 32) return segwitAddress(HRP[network], 1, script.slice(2))
  return null
}

class Malformed extends Error {}
function reader (bytes, from) {
  let at = from
  const take = (length) => {
    if (!Number.isSafeInteger(length) || length < 0 || at + length > bytes.length) throw new Malformed()
    const out = bytes.slice(at, at + length)
    at += length
    return out
  }
  const number = (length) => Array.from(take(length)).reduceRight((sum, byte) => sum * 256 + byte, 0)
  const varint = () => {
    const first = take(1)[0]
    return first < 0xfd ? first : first === 0xfd ? number(2) : first === 0xfe ? number(4) : refuseLong()
  }
  const refuseLong = () => { throw new Malformed() }
  return { take, number, varint, done: () => at === bytes.length }
}

/** The key and value of each entry of a PSBT map, up to its end. */
function readMap (input) {
  const entries = []
  for (;;) {
    const keyLength = input.varint()
    if (keyLength === 0) return entries
    if (entries.length >= 1_000) throw new Malformed()
    entries.push({ key: input.take(keyLength), value: input.take(input.varint()) })
  }
}

/** The unsigned transaction of a PSBT (a version, inputs with no script and outputs with an amount and a script), or null when the bytes are not one. */
function readTransaction (raw) {
  try {
    const input = reader(raw, 0)
    const version = input.take(4)
    const inputs = Array.from({ length: input.varint() }, () => ({ txid: input.take(32), vout: input.take(4), script: input.take(input.varint()), sequence: input.take(4) }))
    const outputs = Array.from({ length: input.varint() }, () => ({ amount: BigInt(`0x${hex(input.take(8).reverse())}`), script: input.take(input.varint()) }))
    const locktime = input.take(4)
    if (!input.done() || inputs.length === 0 || outputs.length === 0 || inputs.some((one) => one.script.length !== 0)) return null
    return { version, inputs, outputs, locktime }
  } catch (error) {
    if (error instanceof Malformed || error instanceof RangeError) return null
    throw error
  }
}

const MAGIC = '70736274ff'
/** A PSBT as its unsigned transaction (`raw`, `transaction`) and the entries of the map of each input and each output; null when the bytes are not exactly one PSBT. */
function parsePsbt (bytes) {
  try {
    if (!(bytes instanceof Uint8Array) || bytes.length < 6 || hex(bytes.slice(0, 5)) !== MAGIC) return null
    const input = reader(bytes, 5)
    const unsigned = readMap(input).find((entry) => entry.key.length === 1 && entry.key[0] === 0)
    const transaction = unsigned === undefined ? null : readTransaction(unsigned.value)
    if (transaction === null) return null
    const inputs = transaction.inputs.map(() => readMap(input))
    const outputs = transaction.outputs.map(() => readMap(input))
    return input.done() ? { raw: unsigned.value, transaction, inputs, outputs } : null
  } catch (error) {
    if (error instanceof Malformed || error instanceof RangeError) return null
    throw error
  }
}

const compact = (count) => count < 0xfd ? Uint8Array.of(count) : Uint8Array.of(0xfd, count & 0xff, count >> 8)
/** The amount an input's witness UTXO entry names, or null when it holds none. */
function amountOfInput (entries) {
  const found = entries.find((entry) => entry.key.length === 1 && entry.key[0] === 1)
  return found !== undefined && found.value.length >= 9 ? BigInt(`0x${hex(found.value.slice(0, 8).reverse())}`) : null
}
/**
 * The witness an input holds for a native segwit spend by one of `keys` (each as hex), serialized as a transaction carries it (the count of items, then each with its length): the final witness an
 * Account that finished the input wrote, or the one its single partial signature makes. Null when the input holds neither, holds more than one signature or has one made by another key.
 */
function witnessOfInput (entries, keys) {
  const found = entries.find((entry) => entry.key.length === 1 && entry.key[0] === 8)
  if (found !== undefined) {
    try {
      const input = reader(found.value, 0)
      const items = Array.from({ length: input.varint() }, () => input.take(input.varint()))
      return input.done() && items.length === 2 && keys.includes(hex(items[1])) ? found.value : null
    } catch (error) {
      if (error instanceof Malformed || error instanceof RangeError) return null
      throw error
    }
  }
  const signatures = entries.filter((entry) => entry.key.length === 34 && entry.key[0] === 2)
  if (signatures.length !== 1 || !keys.includes(hex(signatures[0].key.slice(1)))) return null
  const [{ key, value }] = signatures
  return concat(Uint8Array.of(2), compact(value.length), value, compact(33), key.slice(1))
}

/** The signed transaction in the serialization the network takes, when every input holds a witness by one of `keys` (`witnessOfInput`); null when one does not. */
function finalTransaction (psbt, keys) {
  const witnesses = psbt.inputs.map((entries) => witnessOfInput(entries, keys))
  if (witnesses.some((witness) => witness === null)) return null
  const { version, inputs, outputs, locktime } = psbt.transaction
  const amount = (value) => bytesOfHex(value.toString(16).padStart(16, '0')).reverse()
  return concat(
    version, Uint8Array.of(0, 1), compact(inputs.length), ...inputs.map((one) => concat(one.txid, one.vout, Uint8Array.of(0), one.sequence)),
    compact(outputs.length), ...outputs.map((one) => concat(amount(one.amount), compact(one.script.length), one.script)), ...witnesses, locktime
  )
}

window.fixtureBitcoin = { addressOfScript, amountOfInput, bytesOfHex, concat, finalTransaction, hash160, hex, parsePsbt, ripemd160, scriptOfKey, segwitAddress, sha256, tweakedKey, witnessOfInput }
})()
