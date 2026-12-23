// Independently recomputes every row of src/packages/coin-lib/keys/key-vectors.json with node:crypto and BigInt only.
//
// A VERIFIER, NOT A GENERATOR: no mode writes the table, whose values were copied from the published sources
// its rows name. The wallet's key layer (noble and scure) is checked against the same rows by its own test;
// agreement of two stacks is the point. vectors.mjs refuses this file, and every file it imports, if one
// imports anything but node:* and a file of this folder.
//
// Everything here is transcribed from the specifications (BIP-32, BIP-39, BIP-340, RFC 6979, EIP-55), never
// from the key layer. The English word list is the BIP-39 file as published, pinned by its hash.

import { createECDH, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { keccak256Hex } from './keccak.mjs'

const TABLE = new URL('../../../src/packages/coin-lib/keys/key-vectors.json', import.meta.url)
const WORDLIST = new URL('./bip39-english.txt', import.meta.url)
const WORDLIST_SHA256 = '2f5eed53a4727b4bf8880d8f3f199efc90e58503646d9ff8eff3a2ed3b24dbda'

/** Rows the table must keep, by kind. Raise them when rows are added; never lower them. */
export const FLOORS = { phrases: 48, derivations: 32, schnorr: 4, ecdsa: 6, nfkdPhrases: 1, ethereumAddresses: 3, hardenedBoundary: 1 }
export const MINIMUM = FLOORS.phrases + FLOORS.derivations + FLOORS.schnorr + FLOORS.ecdsa

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const P = 0xfffffffffffffffffffffffffffffffffffffffffffffffffffffffefffffc2fn
const HARDENED = 0x80000000
const VERSIONS = { xprv: 0x0488ade4, xpub: 0x0488b21e, zprv: 0x04b2430c, zpub: 0x04b24746 }
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'

const sha256 = (...parts) => createHash('sha256').update(Buffer.concat(parts)).digest()
const hmac = (algorithm, key, ...parts) => createHmac(algorithm, key).update(Buffer.concat(parts)).digest()
const hash160 = (bytes) => createHash('ripemd160').update(sha256(bytes)).digest()
const int = (bytes) => BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`)
const bytes32 = (value) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const u32 = (value) => { const out = Buffer.alloc(4); out.writeUInt32BE(value); return out }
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

function base58check (payload) {
  const data = Buffer.concat([payload, sha256(sha256(payload)).subarray(0, 4)])
  let value = int(data)
  let text = ''
  for (; value > 0n; value /= 58n) text = BASE58[Number(value % 58n)] + text
  for (const byte of data) { if (byte !== 0) break; text = `1${text}` }
  return text
}

/** The compressed (33 bytes) or uncompressed (65) public key of a private key, by OpenSSL's point multiplication. */
function publicKeyOf (privateKey, compressed = true) {
  const ecdh = createECDH('secp256k1')
  ecdh.setPrivateKey(privateKey)
  return ecdh.getPublicKey(null, compressed ? 'compressed' : 'uncompressed')
}

/** BIP-32 private derivation of every step of `path`, from a seed. */
function deriveNodes (seed, path) {
  const master = hmac('sha512', 'Bitcoin seed', seed)
  let node = { key: master.subarray(0, 32), chain: master.subarray(32), depth: 0, fingerprint: Buffer.alloc(4), index: 0 }
  const steps = path === 'm' ? [] : path.slice(2).split('/')
  for (const step of steps) {
    const hardened = step.endsWith("'")
    const index = Number(hardened ? step.slice(0, -1) : step) + (hardened ? HARDENED : 0)
    const parent = publicKeyOf(node.key)
    const data = hardened ? Buffer.concat([Buffer.alloc(1), node.key, u32(index)]) : Buffer.concat([parent, u32(index)])
    const split = hmac('sha512', node.chain, data)
    node = { key: bytes32(mod(int(split.subarray(0, 32)) + int(node.key), N)), chain: split.subarray(32), depth: node.depth + 1, fingerprint: hash160(parent).subarray(0, 4), index }
  }
  return node
}

function serialize (node, version, key) {
  return base58check(Buffer.concat([u32(version), Buffer.from([node.depth]), node.fingerprint, u32(node.index), node.chain, key]))
}

/** A path the table writes: m, then decimal indexes below 2^31, each with an optional '. */
const PATH = /^m(?:\/(?:0|[1-9][0-9]*)'?)*$/
function pathIsValid (path) {
  return PATH.test(path) && path.split('/').slice(1).every((step) => Number(step.replace("'", '')) < HARDENED)
}

const nfkd = (text) => text.normalize('NFKD')
const seedOf = (phrase, passphrase) => pbkdf2Sync(nfkd(phrase), nfkd(`mnemonic${passphrase}`), 2048, 64, 'sha512')

let wordlist = null
function englishWords () {
  if (wordlist === null) {
    const file = readFileSync(WORDLIST)
    if (createHash('sha256').update(file).digest('hex') !== WORDLIST_SHA256) throw new Error('bip39-english.txt is not the published BIP-39 word list')
    wordlist = file.toString('utf8').trim().split('\n')
  }
  return wordlist
}

/** BIP-39: the entropy, then its first ENT/32 checksum bits, read as 11-bit word indexes. */
function phraseOfEntropy (entropy) {
  const words = englishWords()
  const checksumBits = entropy.length / 4
  const bits = int(entropy).toString(2).padStart(entropy.length * 8, '0') + int(sha256(entropy)).toString(2).padStart(256, '0').slice(0, checksumBits)
  return bits.match(/.{11}/g).map((chunk) => words[parseInt(chunk, 2)]).join(' ')
}

function taggedHash (tag, ...parts) {
  const prefix = sha256(Buffer.from(tag, 'utf8'))
  return sha256(prefix, prefix, ...parts)
}

/** BIP-340 signing, as the specification's default signing algorithm gives it. */
function schnorrSign (secret, message, aux) {
  const evenY = (point) => point[0] === 2
  const d0 = int(secret)
  const point = publicKeyOf(secret)
  const d = evenY(point) ? d0 : N - d0
  const xOnly = point.subarray(1)
  const mask = taggedHash('BIP0340/aux', aux)
  const t = Buffer.from(bytes32(d).map((byte, at) => byte ^ mask[at]))
  const k0 = mod(int(taggedHash('BIP0340/nonce', t, xOnly, message)), N)
  const nonce = publicKeyOf(bytes32(k0))
  const k = evenY(nonce) ? k0 : N - k0
  const e = mod(int(taggedHash('BIP0340/challenge', nonce.subarray(1), xOnly, message)), N)
  return Buffer.concat([nonce.subarray(1), bytes32(mod(k + e * d, N))])
}

/** RFC 6979 section 3.2 with HMAC-SHA256: the deterministic nonce for a private key and a 32-byte digest. */
function rfc6979Nonce (secret, digest) {
  const reduced = bytes32(mod(int(digest), N))
  let v = Buffer.alloc(32, 1)
  let k = Buffer.alloc(32, 0)
  k = hmac('sha256', k, v, Buffer.from([0]), secret, reduced)
  v = hmac('sha256', k, v)
  k = hmac('sha256', k, v, Buffer.from([1]), secret, reduced)
  v = hmac('sha256', k, v)
  for (;;) {
    v = hmac('sha256', k, v)
    const candidate = int(v)
    if (candidate >= 1n && candidate < N) return bytes32(candidate)
    k = hmac('sha256', k, v, Buffer.from([0]))
    v = hmac('sha256', k, v)
  }
}

/** ECDSA with the RFC 6979 nonce and the low s. */
function ecdsaSign (secret, digest) {
  const nonce = rfc6979Nonce(secret, digest)
  const r = mod(int(publicKeyOf(nonce).subarray(1)), N)
  let s = mod(inverse(int(nonce), N) * (int(digest) + r * int(secret)), N)
  if (s > N / 2n) s = N - s
  return { nonce, signature: Buffer.concat([bytes32(r), bytes32(s)]) }
}

/** EIP-55: the last 20 bytes of the key's Keccak-256, upper-cased where the hash of the lower-case text says. */
function ethereumAddress (privateKey) {
  const lower = keccak256Hex(publicKeyOf(privateKey, false).subarray(1)).slice(-40)
  const hash = keccak256Hex(lower)
  return `0x${[...lower].map((digit, at) => (parseInt(hash[at], 16) >= 8 ? digit.toUpperCase() : digit)).join('')}`
}

function checkPhrase (row, failures) {
  const seed = seedOf(row.phrase, row.passphrase)
  if (seed.toString('hex') !== row.seed) failures.push(`${row.source}: seed expected ${row.seed}, recomputed ${seed.toString('hex')}`)
  const root = deriveNodes(seed, 'm')
  const xprv = serialize(root, VERSIONS.xprv, Buffer.concat([Buffer.alloc(1), root.key]))
  if (xprv !== row.rootExtendedPrivate) failures.push(`${row.source}: root key expected ${row.rootExtendedPrivate}, recomputed ${xprv}`)
  if (row.wordlist === 'english') {
    const phrase = phraseOfEntropy(Buffer.from(row.entropy, 'hex'))
    if (phrase !== row.phrase) failures.push(`${row.source}: phrase expected ${row.phrase}, recomputed ${phrase}`)
  }
}

function checkDerivation (row, failures) {
  if (!pathIsValid(row.path)) { failures.push(`${row.source}: path ${row.path} is not a path`); return }
  const seed = row.seed === undefined ? seedOf(row.phrase, row.passphrase) : Buffer.from(row.seed, 'hex')
  const node = deriveNodes(seed, row.path)
  const compare = (field, recomputed) => {
    if (row[field] !== undefined && row[field] !== recomputed) failures.push(`${row.source}: ${field} expected ${row[field]}, recomputed ${recomputed}`)
  }
  const pub = publicKeyOf(node.key)
  const version = (field) => VERSIONS[row[field]?.slice(0, 4)]
  if (row.extendedPrivate !== undefined) compare('extendedPrivate', serialize(node, version('extendedPrivate'), Buffer.concat([Buffer.alloc(1), node.key])))
  if (row.extendedPublic !== undefined) compare('extendedPublic', serialize(node, version('extendedPublic'), pub))
  if (row.privateKey !== undefined) compare('privateKey', node.key.toString('hex'))
  if (row.privateKeyWif !== undefined) compare('privateKeyWif', base58check(Buffer.concat([Buffer.from([0x80]), node.key, Buffer.from([1])])))
  if (row.publicKey !== undefined) compare('publicKey', pub.toString('hex'))
  if (row.xOnlyPublicKey !== undefined) compare('xOnlyPublicKey', pub.subarray(1).toString('hex'))
  if (row.address !== undefined) compare('address', ethereumAddress(node.key))
}

function checkSchnorr (row, failures) {
  const secret = Buffer.from(row.secretKey, 'hex')
  const publicKey = publicKeyOf(secret).subarray(1).toString('hex')
  if (publicKey !== row.publicKey) failures.push(`${row.source}: public key expected ${row.publicKey}, recomputed ${publicKey}`)
  const signature = schnorrSign(secret, Buffer.from(row.message, 'hex'), Buffer.from(row.auxRand, 'hex')).toString('hex')
  if (signature !== row.signature) failures.push(`${row.source}: signature expected ${row.signature}, recomputed ${signature}`)
}

function checkEcdsa (row, failures) {
  const { nonce, signature } = ecdsaSign(Buffer.from(row.privateKey, 'hex'), sha256(Buffer.from(row.message, 'utf8')))
  if (nonce.toString('hex') !== row.nonce) failures.push(`${row.source} (${JSON.stringify(row.message.slice(0, 24))}): nonce expected ${row.nonce}, recomputed ${nonce.toString('hex')}`)
  if (signature.toString('hex') !== row.signature) failures.push(`${row.source} (${JSON.stringify(row.message.slice(0, 24))}): signature expected ${row.signature}, recomputed ${signature.toString('hex')}`)
}

/** @returns {{ failures: string[], rows: number, summary: string }} */
export function verify (table = JSON.parse(readFileSync(TABLE, 'utf8'))) {
  const failures = []
  const phrases = table.phrases ?? []
  const derivations = table.derivations ?? []
  const schnorr = table.schnorr ?? []
  const ecdsa = table.ecdsa ?? []

  const counts = {
    phrases: phrases.length,
    derivations: derivations.length,
    schnorr: schnorr.length,
    ecdsa: ecdsa.length,
    nfkdPhrases: phrases.filter((row) => nfkd(row.phrase) !== row.phrase && nfkd(row.passphrase) !== row.passphrase).length,
    ethereumAddresses: derivations.filter((row) => row.address !== undefined).length,
    hardenedBoundary: derivations.filter((row) => row.path?.includes("/2147483647'")).length
  }
  for (const [kind, floor] of Object.entries(FLOORS)) {
    if (counts[kind] < floor) failures.push(`the table has ${String(counts[kind])} ${kind} rows, below the floor of ${String(floor)}. Rows are never removed`)
  }

  const run = (rows, check) => rows.forEach((row) => {
    try { check(row, failures) } catch (error) { failures.push(`${String(row.source)}: ${error instanceof Error ? error.message : String(error)}`) }
  })
  run(phrases, checkPhrase)
  run(derivations, checkDerivation)
  run(schnorr, checkSchnorr)
  run(ecdsa, checkEcdsa)

  const rows = phrases.length + derivations.length + schnorr.length + ecdsa.length
  return {
    failures,
    rows,
    summary: `${String(counts.phrases)} phrases (${String(counts.nfkdPhrases)} changing under NFKD), ${String(counts.derivations)} derivations, ${String(counts.schnorr)} BIP-340, ${String(counts.ecdsa)} RFC 6979 signatures`
  }
}
