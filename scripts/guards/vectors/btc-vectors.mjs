// Independently recomputes every row of src/standards/coins/btc-0-1.vectors.json with node:crypto and BigInt only.
//
// A VERIFIER, NOT A GENERATOR: nothing here writes the table, whose values were copied from the BIPs each row
// names. The wallet's Bitcoin code (noble, scure) is checked against the same rows by its own tests; agreement of
// two stacks is the point. vectors.mjs refuses this file if it imports anything but node:* and files of this folder.
//
// Everything here is transcribed from BIP-32, BIP-39, BIP-84, BIP-86, BIP-143, BIP-173, BIP-322, BIP-340, BIP-341 and
// BIP-350, never from the wallet code. Signatures are verified, not made: a verifier needs no randomness.

import { createECDH, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'

const TABLE = new URL('../../../src/standards/coins/btc-0-1.vectors.json', import.meta.url)

/** Rows the table must keep. Raise when rows are added; never lower. */
export const FLOORS = { addresses: 6, codecValid: 8, codecInvalid: 23, sighash: 1, taproot: 7, hashes: 3, simple: 5, invalid: 8 }
export const MINIMUM = Object.values(FLOORS).reduce((sum, count) => sum + count, 0)

const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn
const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const G = [0x79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798n, 0x483ada7726a3c4655da4fbfc0e1108a8fd17b448a68554199c47d08ffb10d4b8n]
const HARDENED = 0x80000000

const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const hash256 = (...parts) => sha256(sha256(...parts))
const hash160 = (bytes) => createHash('ripemd160').update(sha256(bytes)).digest()
const hmac = (key, ...parts) => createHmac('sha512', key).update(Buffer.concat(parts)).digest()
const taggedHash = (tag, ...parts) => sha256(sha256(Buffer.from(tag)), sha256(Buffer.from(tag)), ...parts)
const int = (bytes) => BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`)
const bytes32 = (value) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const u32 = (value) => { const out = Buffer.alloc(4); out.writeUInt32LE(value); return out }
const u64 = (value) => { const out = Buffer.alloc(8); out.writeBigUInt64LE(BigInt(value)); return out }
const mod = (value, modulus) => ((value % modulus) + modulus) % modulus
const hex = (bytes) => Buffer.from(bytes).toString('hex')
const fromHex = (text) => Buffer.from(text, 'hex')
const compact = (n) => (n < 0xfd ? Buffer.from([n]) : n <= 0xffff ? Buffer.from([0xfd, n & 255, n >> 8]) : Buffer.from([0xfe, ...u32(n)]))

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

// Jacobian points [X, Y, Z]; null is the point at infinity.
function double (point) {
  if (point === null || point[1] === 0n) return null
  const [x, y, z] = point
  const s = (4n * x * y * y) % P
  const m = (3n * x * x) % P
  const x3 = mod(m * m - 2n * s, P)
  return [x3, mod(m * (s - x3) - 8n * y * y * y * y, P), (2n * y * z) % P]
}
function add (a, b) {
  if (a === null) return b
  if (b === null) return a
  const [x1, y1, z1] = a
  const [x2, y2, z2] = b
  const u1 = (x1 * z2 * z2) % P; const u2 = (x2 * z1 * z1) % P
  const s1 = (y1 * z2 * z2 * z2) % P; const s2 = (y2 * z1 * z1 * z1) % P
  if (u1 === u2) return s1 === s2 ? double(a) : null
  const h = mod(u2 - u1, P); const r = mod(s2 - s1, P)
  const x3 = mod(r * r - h * h * h - 2n * u1 * h * h, P)
  return [x3, mod(r * (u1 * h * h - x3) - s1 * h * h * h, P), (h * z1 * z2) % P]
}
function multiply (point, scalar) {
  let result = null
  let addend = [point[0], point[1], 1n]
  for (let k = mod(scalar, N); k > 0n; k >>= 1n) {
    if (k & 1n) result = add(result, addend)
    addend = double(addend)
  }
  return result
}
function affine (point) {
  if (point === null) return null
  const zi = inverse(point[2], P)
  return [(point[0] * zi * zi) % P, (point[1] * zi * zi * zi) % P]
}
const negate = (point) => [point[0], mod(-point[1], P), point[2]]
const sqrt = (value) => { const root = power(value, (P + 1n) / 4n, P); return (root * root) % P === mod(value, P) ? root : null }
function liftX (x, even = true) {
  if (x >= P) return null
  const y = sqrt(x * x * x + 7n)
  if (y === null) return null
  return [x, (y % 2n === 0n) === even ? y : P - y]
}
const decompress = (key) => liftX(int(key.subarray(1)), key[0] === 2)
const compress = (point) => Buffer.concat([Buffer.from([point[1] % 2n === 0n ? 2 : 3]), bytes32(point[0])])
const publicKeyOf = (secret) => { const ecdh = createECDH('secp256k1'); ecdh.setPrivateKey(secret); return ecdh.getPublicKey(null, 'compressed') }

function ecdsaVerify (publicKey, digest, der) {
  if (der[0] !== 0x30 || der[1] !== der.length - 2 || der[2] !== 2) return false
  const lr = der[3]
  const r = int(der.subarray(4, 4 + lr))
  if (der[4 + lr] !== 2 || der[5 + lr] !== der.length - 6 - lr) return false
  const s = int(der.subarray(6 + lr))
  const q = decompress(publicKey)
  if (q === null || r < 1n || r >= N || s < 1n || s >= N) return false
  const w = inverse(s, N)
  const point = affine(add(multiply(G, mod(int(digest) * w, N)), multiply(q, mod(r * w, N))))
  return point !== null && mod(point[0], N) === r
}

function schnorrVerify (publicX, message, signature) {
  const lifted = liftX(int(publicX))
  if (lifted === null || signature.length !== 64) return false
  const r = int(signature.subarray(0, 32)); const s = int(signature.subarray(32))
  if (r >= P || s >= N) return false
  const e = mod(int(taggedHash('BIP0340/challenge', signature.subarray(0, 32), publicX, message)), N)
  const point = affine(add(multiply(G, s), negate(multiply(lifted, e))))
  return point !== null && point[1] % 2n === 0n && point[0] === r
}

const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
function base58Decode (text) {
  let value = 0n
  for (const char of text) value = value * 58n + BigInt(BASE58.indexOf(char))
  const body = Buffer.from(value.toString(16).padStart(2, '0').replace(/^(.)$/, '0$1'), 'hex')
  const zeros = text.length - text.replace(/^1+/, '').length
  const raw = Buffer.concat([Buffer.alloc(zeros), body.length % 2 ? Buffer.concat([Buffer.from([0]), body]) : body])
  const payload = raw.subarray(0, -4)
  return hex(hash256(payload).subarray(0, 4)) === hex(raw.subarray(-4)) ? payload : null
}

const CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l'
function polymod (values) {
  const generator = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3]
  let check = 1
  for (const value of values) {
    const top = check >>> 25
    check = ((check & 0x1ffffff) << 5) ^ value
    for (let bit = 0; bit < 5; bit += 1) if ((top >>> bit) & 1) check ^= generator[bit]
  }
  return check >>> 0
}
const expand = (hrp) => [...[...hrp].map((c) => c.charCodeAt(0) >> 5), 0, ...[...hrp].map((c) => c.charCodeAt(0) & 31)]
function convertBits (data, from, to, pad) {
  let acc = 0; let bits = 0
  const out = []
  for (const value of data) {
    acc = (acc << from) | value; bits += from
    while (bits >= to) { bits -= to; out.push((acc >> bits) & ((1 << to) - 1)) }
    acc &= (1 << bits) - 1
  }
  if (pad) { if (bits > 0) out.push((acc << (to - bits)) & ((1 << to) - 1)) } else if (bits >= from || acc !== 0) return null
  return out
}
function bech32Encode (hrp, data, constant) {
  const mix = polymod([...expand(hrp), ...data, 0, 0, 0, 0, 0, 0]) ^ constant
  const checksum = Array.from({ length: 6 }, (_, at) => (mix >>> (5 * (5 - at))) & 31)
  return `${hrp}1${[...data, ...checksum].map((value) => CHARSET[value]).join('')}`
}
const programAddress = (hrp, version, program) => bech32Encode(hrp, [version, ...convertBits(program, 8, 5, true)], version === 0 ? 1 : 0x2bc830a3)

/** BIP-173 and BIP-350 reference decoding of a segwit address for `hrp`; null for anything the BIPs call invalid. */
function segwitDecode (hrp, address) {
  if (address.length < 8 || address.length > 90 || [...address].some((c) => c.charCodeAt(0) < 33 || c.charCodeAt(0) > 126)) return null
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return null
  const text = address.toLowerCase()
  const split = text.lastIndexOf('1')
  if (split < 1 || split + 7 > text.length || text.slice(0, split) !== hrp) return null
  const data = [...text.slice(split + 1)].map((c) => CHARSET.indexOf(c))
  if (data.includes(-1)) return null
  const constant = polymod([...expand(hrp), ...data])
  const version = data[0]
  if (version > 16 || constant !== (version === 0 ? 1 : 0x2bc830a3)) return null
  const program = convertBits(data.slice(1, -6), 5, 8, false)
  if (program === null || program.length < 2 || program.length > 40 || (version === 0 && program.length !== 20 && program.length !== 32)) return null
  return { version, program: Buffer.from(program) }
}
const scriptOf = (decoded) => Buffer.concat([Buffer.from([decoded.version === 0 ? 0 : 0x50 + decoded.version, decoded.program.length]), decoded.program])
const decodeAny = (address) => ['bc', 'tb', 'bcrt'].map((hrp) => segwitDecode(hrp, address)).find((found) => found !== null) ?? null

function derive (seed, path) {
  let [key, chain] = [hmac('Bitcoin seed', seed).subarray(0, 32), hmac('Bitcoin seed', seed).subarray(32)]
  for (const part of path.split('/').slice(1)) {
    const hardened = part.endsWith("'")
    const index = Number(hardened ? part.slice(0, -1) : part) + (hardened ? HARDENED : 0)
    const data = Buffer.concat([hardened ? Buffer.concat([Buffer.from([0]), key]) : publicKeyOf(key), Buffer.from([index >>> 24, (index >>> 16) & 255, (index >>> 8) & 255, index & 255])])
    const out = hmac(chain, data)
    key = bytes32(mod(int(out.subarray(0, 32)) + int(key), N)); chain = out.subarray(32)
  }
  return key
}

function checkAddress (row, failures) {
  const seed = pbkdf2Sync(row.phrase.normalize('NFKD'), 'mnemonic', 2048, 64, 'sha512')
  const secret = derive(seed, row.path)
  const pub = publicKeyOf(secret)
  if (row.format === 'p2wpkh') {
    if (hex(pub) !== row.publicKey) failures.push(`${row.source}: public key ${hex(pub)}`)
    if (programAddress('bc', 0, hash160(pub)) !== row.address) failures.push(`${row.source}: address ${programAddress('bc', 0, hash160(pub))}`)
    const wif = base58Decode(row.privateKeyWif)
    if (wif === null || hex(wif) !== `80${hex(secret)}01`) failures.push(`${row.source}: private key does not match its WIF`)
    return
  }
  const internal = pub.subarray(1)
  const tweak = int(taggedHash('TapTweak', internal))
  const output = affine(add([...liftX(int(internal))].concat(1n), multiply(G, tweak)))
  const x = bytes32(output[0])
  if (hex(internal) !== row.internalKey) failures.push(`${row.source}: internal key ${hex(internal)}`)
  if (hex(x) !== row.outputKey || `5120${hex(x)}` !== row.scriptPubKey) failures.push(`${row.source}: output key ${hex(x)}`)
  if (programAddress('bc', 1, x) !== row.address) failures.push(`${row.source}: address ${programAddress('bc', 1, x)}`)
}

function checkCodec (table, failures) {
  for (const row of table.valid) {
    const decoded = decodeAny(row.address)
    if (decoded === null || hex(scriptOf(decoded)) !== row.scriptPubKey) failures.push(`valid ${row.address}: not read as ${row.scriptPubKey}`)
  }
  for (const row of table.invalid) {
    if (decodeAny(row.address) !== null) failures.push(`invalid ${row.address} (${row.reason}) was accepted`)
  }
}

/** The pieces of a legacy-serialised transaction a sighash needs. */
function parseTx (raw) {
  let at = 0
  const take = (n) => { const out = raw.subarray(at, at + n); at += n; return out }
  const count = () => { const first = take(1)[0]; return first < 0xfd ? first : first === 0xfd ? take(2).readUInt16LE() : take(4).readUInt32LE() }
  const version = take(4)
  const inputs = []; const outputs = []
  for (let n = count(); n > 0; n -= 1) inputs.push({ outpoint: take(36), script: take(count()), sequence: take(4) })
  for (let n = count(); n > 0; n -= 1) { const start = at; const amount = take(8); const script = take(count()); outputs.push({ amount, script, serialized: raw.subarray(start, at) }) }
  return { version, inputs, outputs, lockTime: take(4) }
}

const p2pkhCode = (program) => Buffer.concat([Buffer.from([0x19, 0x76, 0xa9, 0x14]), program, Buffer.from([0x88, 0xac])])
function bip143 (tx, index, scriptCode, amount, hashType) {
  const prevouts = hash256(...tx.inputs.map((input) => input.outpoint))
  const sequences = hash256(...tx.inputs.map((input) => input.sequence))
  const outputs = hash256(...tx.outputs.map((output) => output.serialized))
  const input = tx.inputs[index]
  return hash256(tx.version, prevouts, sequences, input.outpoint, scriptCode, u64(amount), input.sequence, outputs, tx.lockTime, u32(hashType))
}

function checkSighash (row, failures) {
  const tx = parseTx(fromHex(row.unsignedTx))
  const spent = row.inputs[row.inputIndex]
  const program = fromHex(spent.scriptPubKey).subarray(2)
  const digest = bip143(tx, row.inputIndex, p2pkhCode(program), spent.amountSats, 1)
  if (hex(digest) !== row.sigHash) failures.push(`${row.source}: sighash ${hex(digest)}`)
  const pub = publicKeyOf(fromHex(row.privateKey))
  if (hex(pub) !== row.publicKey || hex(hash160(pub)) !== hex(program)) failures.push(`${row.source}: key does not pay to the script`)
  const signature = fromHex(row.signature)
  if (signature.at(-1) !== 1 || !ecdsaVerify(pub, digest, signature.subarray(0, -1))) failures.push(`${row.source}: the published signature does not verify`)
}

function bip341 (tx, index, spent, hashType) {
  const anyone = (hashType & 0x80) !== 0
  const base = hashType & 3
  const parts = [Buffer.from([0, hashType]), tx.version, tx.lockTime]
  if (!anyone) {
    parts.push(sha256(...tx.inputs.map((input) => input.outpoint)), sha256(...spent.map((utxo) => u64(utxo.amountSats))))
    parts.push(sha256(...spent.map((utxo) => Buffer.concat([compact(fromHex(utxo.scriptPubKey).length), fromHex(utxo.scriptPubKey)]))), sha256(...tx.inputs.map((input) => input.sequence)))
  }
  if (base !== 2 && base !== 3) parts.push(sha256(...tx.outputs.map((output) => output.serialized)))
  parts.push(Buffer.from([0]))
  if (anyone) {
    const script = fromHex(spent[index].scriptPubKey)
    parts.push(tx.inputs[index].outpoint, u64(spent[index].amountSats), compact(script.length), script, tx.inputs[index].sequence)
  } else {
    parts.push(u32(index))
  }
  if (base === 3) parts.push(sha256(tx.outputs[index].serialized))
  const message = Buffer.concat(parts)
  return { message, digest: taggedHash('TapSighash', message) }
}

function checkTaproot (row, failures) {
  const tx = parseTx(fromHex(row.rawUnsignedTx))
  for (const input of row.inputs) {
    const label = `${row.source} input ${input.inputIndex}`
    const { message, digest } = bip341(tx, input.inputIndex, row.utxosSpent, input.hashType)
    if (hex(message) !== input.sigMsg || hex(digest) !== input.sigHash) failures.push(`${label}: sighash ${hex(digest)}`)
    const secret = int(fromHex(input.internalPrivateKey))
    const point = affine(multiply(G, secret))
    const internal = point[1] % 2n === 0n ? secret : N - secret
    const internalX = bytes32(point[0])
    const evenPoint = liftX(point[0])
    if (hex(internalX) !== input.internalPublicKey) failures.push(`${label}: internal key ${hex(internalX)}`)
    const tweak = int(taggedHash('TapTweak', internalX, input.merkleRoot === null ? Buffer.alloc(0) : fromHex(input.merkleRoot)))
    const outputPoint = affine(add([evenPoint[0], evenPoint[1], 1n], multiply(G, tweak)))
    const tweakedSecret = mod(internal + tweak, N)
    if (hex(bytes32(tweak)) !== input.tweak) failures.push(`${label}: tweak ${hex(bytes32(tweak))}`)
    if (hex(bytes32(tweakedSecret)) !== input.tweakedPrivateKey) failures.push(`${label}: tweaked private key`)
    if (`5120${hex(bytes32(outputPoint[0]))}` !== row.utxosSpent[input.inputIndex].scriptPubKey) failures.push(`${label}: output key is not the one spent`)
    const witness = fromHex(input.witness)
    const typed = witness.length === 65
    if (typed ? witness[64] !== input.hashType : input.hashType !== 0) failures.push(`${label}: the signature's type byte is not ${input.hashType}`)
    if (!schnorrVerify(bytes32(outputPoint[0]), digest, witness.subarray(0, 64))) failures.push(`${label}: the published signature does not verify`)
  }
}

function messageTransactions (message, script) {
  const hash = taggedHash('BIP0322-signed-message', Buffer.from(message, 'utf8'))
  const spend = Buffer.concat([u32(0), Buffer.from([1]), Buffer.alloc(32), u32(0xffffffff), Buffer.from([34, 0, 32]), hash, u32(0), Buffer.from([1]), u64(0), compact(script.length), script, u32(0)])
  const spendId = hash256(spend)
  const sign = Buffer.concat([u32(0), Buffer.from([1]), spendId, u32(0), Buffer.from([0]), u32(0), Buffer.from([1]), u64(0), Buffer.from([1, 0x6a]), u32(0)])
  return { hash, spendId, signId: hash256(sign), tx: parseTx(sign) }
}

function simpleVerifies (address, message, signature) {
  const decoded = decodeAny(address)
  if (decoded === null || signature.length === 0) return false
  const script = scriptOf(decoded)
  const { tx } = messageTransactions(message, script)
  let stack
  try {
    let at = 0
    const take = (n) => { if (at + n > signature.length) throw new Error('short'); const out = signature.subarray(at, at + n); at += n; return out }
    const count = () => { const first = take(1)[0]; if (first >= 0xfd) throw new Error('long'); return first }
    stack = Array.from({ length: count() }, () => take(count()))
    if (at !== signature.length) return false
  } catch {
    return false
  }
  if (decoded.version === 0 && decoded.program.length === 20) {
    if (stack.length !== 2 || stack[0].at(-1) !== 1 || hex(hash160(stack[1])) !== hex(decoded.program)) return false
    return ecdsaVerify(stack[1], bip143(tx, 0, p2pkhCode(decoded.program), 0, 1), stack[0].subarray(0, -1))
  }
  if (decoded.version === 1 && decoded.program.length === 32 && stack.length === 1 && (stack[0].length === 64 || (stack[0].length === 65 && stack[0][64] === 1))) {
    const type = stack[0].length === 65 ? 1 : 0
    const spent = [{ amountSats: 0, scriptPubKey: hex(script) }]
    return schnorrVerify(decoded.program, bip341(tx, 0, spent, type).digest, stack[0].subarray(0, 64))
  }
  return false
}

function decodeSignature (text) {
  if (typeof text !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(text.replace(/^smp/, ''))) return Buffer.alloc(0)
  return Buffer.from(text.replace(/^smp/, ''), 'base64')
}

function checkMessages (table, failures) {
  for (const row of table.hashes) {
    const decoded = decodeAny(row.address)
    const made = messageTransactions(row.message, scriptOf(decoded))
    if (hex(made.hash) !== row.messageHash) failures.push(`message ${JSON.stringify(row.message)}: hash ${hex(made.hash)}`)
    if (hex(Buffer.from(made.spendId).reverse()) !== row.toSpendTxid) failures.push(`message ${JSON.stringify(row.message)}: to_spend ${hex(Buffer.from(made.spendId).reverse())}`)
    if (hex(Buffer.from(made.signId).reverse()) !== row.toSignTxid) failures.push(`message ${JSON.stringify(row.message)}: to_sign ${hex(Buffer.from(made.signId).reverse())}`)
  }
  for (const row of table.simple) {
    for (const signature of row.signatures) {
      if (!simpleVerifies(row.address, row.message, decodeSignature(signature))) failures.push(`${row.type} ${JSON.stringify(row.message)}: a published signature does not verify`)
      if (simpleVerifies(row.address, `${row.message}.`, decodeSignature(signature))) failures.push(`${row.type} ${JSON.stringify(row.message)}: a signature verifies for another message`)
    }
  }
  for (const row of table.invalid) {
    if (simpleVerifies(row.address, row.message, decodeSignature(row.signature))) failures.push(`invalid (${row.description}) verified`)
  }
}

/** Verifies every row of the table; returns the failures, the number of rows checked and a summary line. */
export function verify (table = JSON.parse(readFileSync(TABLE, 'utf8'))) {
  const failures = []
  for (const row of table.addresses) checkAddress(row, failures)
  checkCodec(table.codec, failures)
  for (const row of table.p2wpkhSighash) checkSighash(row, failures)
  for (const row of table.taprootKeyPath) checkTaproot(row, failures)
  checkMessages(table.messages, failures)
  const counts = {
    addresses: table.addresses.length, codecValid: table.codec.valid.length, codecInvalid: table.codec.invalid.length, sighash: table.p2wpkhSighash.length,
    taproot: table.taprootKeyPath.reduce((sum, row) => sum + row.inputs.length, 0), hashes: table.messages.hashes.length,
    simple: table.messages.simple.reduce((sum, row) => sum + row.signatures.length, 0), invalid: table.messages.invalid.length
  }
  for (const [kind, floor] of Object.entries(FLOORS)) if (counts[kind] < floor) failures.push(`${kind}: ${counts[kind]} rows, below the floor of ${floor}`)
  const rows = Object.values(counts).reduce((sum, count) => sum + count, 0)
  return { failures, rows, summary: `${counts.addresses} addresses, ${counts.codecValid + counts.codecInvalid} codec, ${counts.sighash} BIP-143, ${counts.taproot} BIP-341, ${counts.hashes + counts.simple + counts.invalid} BIP-322` }
}
