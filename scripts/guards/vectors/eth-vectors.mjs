// Independently recomputes every row of src/standards/coins/eth-0-1.vectors.json, and the signing vectors of the ETH_0_1
// module (src/standards/official/eth-0-1.json), with node:crypto, keccak.mjs and BigInt only.
//
// A VERIFIER, NOT A GENERATOR: no mode writes a table. Rows that name viem were computed once by viem and are
// checked here by an implementation written from the specifications (EIP-55, EIP-191, EIP-712, EIP-155, EIP-1559,
// RFC 6979, BIP-32, BIP-39), never from the wallet's code. The wallet is checked against the same rows by its own
// test; agreement of three stacks is the point. vectors.mjs refuses this file, and every file it imports, if
// one imports anything but node:* and a file of this folder.

import { createECDH, createHash, createHmac, pbkdf2Sync } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { keccak256, keccak256Hex } from './keccak.mjs'

const TABLE = new URL('../../../src/standards/coins/eth-0-1.vectors.json', import.meta.url)
const MODULE = new URL('../../../src/standards/official/eth-0-1.json', import.meta.url)

/** Rows the table must keep. Raise it when rows are added; never lower it. */
export const MINIMUM = 32

const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n
const HARDENED = 0x80000000
const hex = (bytes) => Buffer.from(bytes).toString('hex')
const bytesOf = (text) => Buffer.from(text.replace(/^0x/, ''), 'hex')
const int = (bytes) => BigInt(`0x${hex(bytes) || '0'}`)
const bytes32 = (value) => Buffer.from(value.toString(16).padStart(64, '0'), 'hex')
const hmac = (algorithm, key, ...parts) => createHmac(algorithm, key).update(Buffer.concat(parts)).digest()
const ecdh = (privateKey) => { const key = createECDH('secp256k1'); key.setPrivateKey(privateKey); return key }

// ---- addresses (EIP-55)

function checksum (address) {
  const lower = address.replace(/^0x/, '').toLowerCase()
  const hash = keccak256Hex(lower)
  return `0x${[...lower].map((digit, index) => Number.parseInt(hash[index], 16) >= 8 ? digit.toUpperCase() : digit).join('')}`
}

const addressOf = (privateKey) => checksum(keccak256(ecdh(privateKey).getPublicKey(null, 'uncompressed').subarray(1)).subarray(12).toString('hex'))

// ---- ECDSA with the nonce of RFC 6979 (HMAC-SHA-256), low s, and the recovery bit

function nonceOf (privateKey, digest) {
  const x = Buffer.from(privateKey)
  const h = bytes32(int(digest) % N)
  let v = Buffer.alloc(32, 1)
  let k = Buffer.alloc(32, 0)
  for (const tag of [0, 1]) {
    k = hmac('sha256', k, v, Buffer.from([tag]), x, h)
    v = hmac('sha256', k, v)
  }
  for (;;) {
    v = hmac('sha256', k, v)
    const candidate = int(v)
    if (candidate >= 1n && candidate < N) return candidate
    k = hmac('sha256', k, v, Buffer.from([0]))
    v = hmac('sha256', k, v)
  }
}

function power (base, exponent, modulus) {
  let result = 1n
  let square = base % modulus
  for (let e = exponent; e > 0n; e >>= 1n) {
    if (e & 1n) result = (result * square) % modulus
    square = (square * square) % modulus
  }
  return result
}

/** r and s as 32 bytes each, and the recovery bit, of the signature of a 32-byte digest. */
function sign (privateKey, digest) {
  const k = nonceOf(privateKey, digest)
  const point = ecdh(bytes32(k)).getPublicKey(null, 'uncompressed')
  const r = int(point.subarray(1, 33)) % N
  let recovery = Number(int(point.subarray(33, 65)) & 1n)
  let s = (power(k, N - 2n, N) * ((int(digest) + r * int(privateKey)) % N)) % N
  if (s > N / 2n) { s = N - s; recovery ^= 1 }
  return { r: bytes32(r), s: bytes32(s), recovery }
}

/** The signature as Ethereum messages write it: r, s, then 27 or 28. */
function messageSignature (privateKey, digest) {
  const { r, s, recovery } = sign(privateKey, digest)
  return `${hex(r)}${hex(s)}${(27 + recovery).toString(16)}`
}

// ---- RLP (the Yellow Paper, appendix B)

const trim = (value) => value === 0n ? Buffer.alloc(0) : Buffer.from(value.toString(16).padStart(Math.ceil(value.toString(16).length / 2) * 2, '0'), 'hex')

function lengthPrefix (length, small) {
  if (length < 56) return Buffer.from([small + length])
  const size = trim(BigInt(length))
  return Buffer.concat([Buffer.from([small + 55 + size.length]), size])
}

function rlp (item) {
  if (Array.isArray(item)) { const body = Buffer.concat(item.map(rlp)); return Buffer.concat([lengthPrefix(body.length, 0xc0), body]) }
  const bytes = typeof item === 'bigint' ? trim(item) : item
  return bytes.length === 1 && bytes[0] < 0x80 ? bytes : Buffer.concat([lengthPrefix(bytes.length, 0x80), bytes])
}

/** The items of an RLP value, the nested ones as arrays. */
function unrlp (bytes, at = 0) {
  const first = bytes[at]
  const span = (offset, size) => int(bytes.subarray(offset, offset + size))
  if (first < 0x80) return [bytes.subarray(at, at + 1), at + 1]
  if (first < 0xb8) return [bytes.subarray(at + 1, at + 1 + first - 0x80), at + 1 + first - 0x80]
  if (first < 0xc0) { const size = first - 0xb7; const length = Number(span(at + 1, size)); return [bytes.subarray(at + 1 + size, at + 1 + size + length), at + 1 + size + length] }
  const [size, length] = first < 0xf8 ? [0, first - 0xc0] : [first - 0xf7, Number(span(at + 1, first - 0xf7))]
  const items = []
  const end = at + 1 + size + length
  for (let offset = at + 1 + size; offset < end;) { const [item, next] = unrlp(bytes, offset); items.push(item); offset = next }
  return [items, end]
}

// ---- transactions (EIP-155 and EIP-1559)

const quantity = (text) => BigInt(text ?? '0x0')

/** The unsigned items of a transaction written as the ETH_0_1 signTransaction argument writes it. */
function unsignedItems (fields) {
  const to = fields.to === undefined ? Buffer.alloc(0) : bytesOf(fields.to)
  const data = fields.data === undefined ? Buffer.alloc(0) : bytesOf(fields.data)
  if (fields.gasPrice !== undefined) return { type: 0, items: [BigInt(fields.nonce), quantity(fields.gasPrice), BigInt(fields.gas), to, quantity(fields.value), data] }
  return { type: 2, items: [BigInt(fields.chainId), BigInt(fields.nonce), quantity(fields.maxPriorityFeePerGas), quantity(fields.maxFeePerGas), BigInt(fields.gas), to, quantity(fields.value), data, []] }
}

function signedTransaction (privateKey, { type, items }, chainId) {
  const signing = type === 0 ? rlp([...items, BigInt(chainId), 0n, 0n]) : Buffer.concat([Buffer.from([2]), rlp(items)])
  const hash = keccak256(signing)
  const { r, s, recovery } = sign(privateKey, hash)
  const tail = type === 0 ? [BigInt(chainId) * 2n + 35n + BigInt(recovery), int(r), int(s)] : [BigInt(recovery), int(r), int(s)]
  const body = rlp([...items, ...tail])
  return { hash: hex(hash), signed: hex(type === 0 ? body : Buffer.concat([Buffer.from([2]), body])), signing }
}

/** The unsigned items of a signed transaction, read from its bytes: for a row whose fields do not carry every item. */
function itemsOfSigned (signed) {
  const bytes = bytesOf(signed)
  const typed = bytes[0] === 2
  const [list] = unrlp(typed ? bytes.subarray(1) : bytes)
  const count = typed ? 9 : 6
  return { type: typed ? 2 : 0, items: list.slice(0, count), v: typed ? null : int(list[6]) }
}

function transactionFailures (row) {
  const failures = []
  const key = bytesOf(row.privateKey)
  const read = itemsOfSigned(row.signedTransaction)
  const chainId = read.type === 0 ? (read.v - 35n) / 2n : int(read.items[0])
  const fromSigned = signedTransaction(key, read, chainId)
  for (const [name, expected, actual] of [['signing hash', row.signingHash, fromSigned.hash], ['signed transaction', row.signedTransaction, fromSigned.signed]]) {
    if (expected !== actual) failures.push(`${row.source}: ${name} expected ${expected}, recomputed ${actual}`)
  }
  if (row.signingData !== undefined && row.signingData !== hex(fromSigned.signing)) failures.push(`${row.source}: signing data expected ${row.signingData}, recomputed ${hex(fromSigned.signing)}`)
  if (row.accessList !== true) {
    const built = signedTransaction(key, unsignedItems(row.fields), row.fields.chainId)
    if (built.signed !== row.signedTransaction) failures.push(`${row.source}: the fields give ${built.signed}, not the signed transaction of the row`)
  }
  return failures
}

// ---- typed data (EIP-712)

const DOMAIN_FIELDS = [['name', 'string'], ['version', 'string'], ['chainId', 'uint256'], ['verifyingContract', 'address'], ['salt', 'bytes32']]

const dependencies = (types, name, found = new Set()) => {
  const base = name.replace(/\[\d*\]$/, '')
  if (found.has(base) || types[base] === undefined) return found
  found.add(base)
  for (const field of types[base]) dependencies(types, field.type, found)
  return found
}

function encodeType (types, name) {
  const others = [...dependencies(types, name)].filter((other) => other !== name).sort()
  return [name, ...others].map((type) => `${type}(${types[type].map((field) => `${field.type} ${field.name}`).join(',')})`).join('')
}

function numberOf (value) {
  if (typeof value === 'number') return BigInt(value)
  return value.startsWith('-') ? -BigInt(value.slice(1)) : BigInt(value)
}

function encodeValue (types, type, value) {
  const array = /^(.+)\[\d*\]$/.exec(type)
  if (array !== null) return keccak256(Buffer.concat(value.map((item) => encodeValue(types, array[1], item))))
  if (types[type] !== undefined) return hashStruct(types, type, value)
  if (type === 'string') return keccak256(Buffer.from(value, 'utf8'))
  if (type === 'bytes') return keccak256(bytesOf(value))
  if (type === 'bool') return bytes32(value ? 1n : 0n)
  if (type === 'address') return bytes32(int(bytesOf(value)))
  const fixed = /^bytes(\d+)$/.exec(type)
  if (fixed !== null) return Buffer.concat([bytesOf(value), Buffer.alloc(32 - Number(fixed[1]))])
  const integer = /^(u?)int(\d+)$/.exec(type)
  if (integer !== null) return bytes32(BigInt.asUintN(256, numberOf(value)))
  throw new Error(`type ${type} is not one of EIP-712`)
}

function hashStruct (types, name, value) {
  const head = keccak256(encodeType(types, name))
  return keccak256(Buffer.concat([head, ...types[name].map((field) => encodeValue(types, field.type, value[field.name]))]))
}

function typedDigest (typedData) {
  const request = typeof typedData === 'string' ? JSON.parse(typedData) : typedData
  const types = { ...request.types }
  types.EIP712Domain ??= DOMAIN_FIELDS.filter(([name]) => request.domain[name] !== undefined).map(([name, type]) => ({ name, type }))
  const domainSeparator = hashStruct(types, 'EIP712Domain', request.domain)
  const structHash = hashStruct(types, request.primaryType, request.message)
  return { domainSeparator: hex(domainSeparator), structHash: hex(structHash), digest: keccak256(Buffer.concat([Buffer.from([0x19, 0x01]), domainSeparator, structHash])) }
}

const messageDigest = (message) => keccak256(Buffer.concat([Buffer.from(`\x19Ethereum Signed Message:\n${message.length}`, 'latin1'), message]))

// ---- derivation (BIP-39 seed, BIP-32 private keys)

function derive (phrase, path) {
  const seed = pbkdf2Sync(phrase.normalize('NFKD'), 'mnemonic', 2048, 64, 'sha512')
  let digest = hmac('sha512', Buffer.from('Bitcoin seed'), seed)
  let key = int(digest.subarray(0, 32))
  let chain = digest.subarray(32)
  for (const step of path.split('/').slice(1)) {
    const hardened = step.endsWith("'")
    const index = Number(hardened ? step.slice(0, -1) : step) + (hardened ? HARDENED : 0)
    const suffix = Buffer.alloc(4)
    suffix.writeUInt32BE(index)
    const source = hardened ? Buffer.concat([Buffer.from([0]), bytes32(key)]) : ecdh(bytes32(key)).getPublicKey(null, 'compressed')
    digest = hmac('sha512', chain, source, suffix)
    key = (int(digest.subarray(0, 32)) + key) % N
    chain = digest.subarray(32)
  }
  return bytes32(key)
}

// ---- the checks

function addressFailures (row) {
  const lower = checksum(row.address.toLowerCase())
  return lower === row.address ? [] : [`${row.source}: ${row.address} is spelled ${lower} by EIP-55`]
}

function messageFailures (row) {
  const failures = []
  const key = row.privateKey === undefined ? derive(row.phrase, row.path) : bytesOf(row.privateKey)
  if (addressOf(key) !== row.address) failures.push(`${row.source}: the key gives ${addressOf(key)}, not ${row.address}`)
  const publicKey = ecdh(key).getPublicKey('hex', 'compressed')
  if (row.publicKey !== publicKey) failures.push(`${row.source}: public key expected ${row.publicKey}, recomputed ${publicKey}`)
  const digest = messageDigest(bytesOf(row.messageHex))
  if (row.digest !== undefined && row.digest !== hex(digest)) failures.push(`${row.source}: digest expected ${row.digest}, recomputed ${hex(digest)}`)
  const signature = messageSignature(key, digest)
  if (row.signature !== signature) failures.push(`${row.source}: signature expected ${row.signature}, recomputed ${signature}`)
  return failures
}

function typedDataFailures (row) {
  const failures = []
  const key = bytesOf(row.privateKey)
  const { domainSeparator, structHash, digest } = typedDigest(row.typedData)
  for (const [name, expected, actual] of [['domain separator', row.domainSeparator, domainSeparator], ['struct hash', row.structHash, structHash], ['digest', row.digest, hex(digest)]]) {
    if (expected !== undefined && expected !== actual) failures.push(`${row.source}: ${name} expected ${expected}, recomputed ${actual}`)
  }
  const signature = messageSignature(key, digest)
  if (row.signature !== signature) failures.push(`${row.source}: signature expected ${row.signature}, recomputed ${signature}`)
  return failures
}

function listFailures (row) {
  const address = addressOf(derive(row.phrase, row.path))
  return address === row.address ? [] : [`${row.source}: ${row.path} gives ${address}, not ${row.address}`]
}

/** What the signing vectors of the module say, recomputed with the key of keccak-256("cow"): the module is checked against the same independent code. */
function moduleFailures (module) {
  const failures = []
  const key = keccak256('cow')
  let checked = 0
  for (const vector of module.behaviour.vectors) {
    if (vector.expect.kind !== 'equals') continue
    let expected
    if (vector.fn === 'getAddresses') expected = [addressOf(key)]
    else if (vector.fn === 'signMessage') expected = messageSignature(key, messageDigest(bytesOf(vector.args[0])))
    else if (vector.fn === 'signTypedData') expected = messageSignature(key, typedDigest(vector.args[0]).digest)
    else if (vector.fn === 'signTransaction') { const fields = vector.args[0]; expected = signedTransaction(key, unsignedItems(fields), fields.chainId).signed } else continue
    checked += 1
    if (JSON.stringify(expected) !== JSON.stringify(vector.expect.value)) failures.push(`the module's ${vector.fn} vector expects ${JSON.stringify(vector.expect.value)}, recomputed ${JSON.stringify(expected)}`)
  }
  if (checked < 6) failures.push(`only ${String(checked)} signing vectors of the module were checked, below the floor of 6`)
  return { failures, checked }
}

/** @returns {{ failures: string[], rows: number, summary: string }} */
export function verify (table = JSON.parse(readFileSync(TABLE, 'utf8')), module = JSON.parse(readFileSync(MODULE, 'utf8'))) {
  const sections = [
    ['addresses', addressFailures], ['messages', messageFailures], ['typedData', typedDataFailures], ['transactions', transactionFailures], ['lists', listFailures]
  ]
  const failures = []
  let rows = 0
  for (const [name, check] of sections) {
    for (const row of table[name] ?? []) { rows += 1; failures.push(...check(row)) }
  }
  const forModule = moduleFailures(module)
  failures.push(...forModule.failures)
  return { failures, rows, summary: `${String(forModule.checked)} signing vectors of eth-0-1.json, EIP-55, EIP-191, EIP-712, EIP-155, EIP-1559, BIP-32` }
}
