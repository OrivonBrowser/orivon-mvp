// What an Ethereum payload of the browser says, read for the device: the kind of signing it is (the EIP-4527 data type), the exact bytes
// the device is shown, the chain it names, and the 32 bytes every honest signature of it is over. The browser sends one tag byte and then
// the body (its `sign-payloads/eth.ts`); the same reading gives the digest the answer is held to, so the device is never believed on
// its own word about what it signed. The browser has read the payload before it asks: a payload this file cannot read is `failed`, and
// one the firmware does not take (a typed transaction other than 0x02, a chain id no CBOR number holds) is `unsupported`.

import { hashTypedData, keccak_256 } from '../vendor/eth-digest.js'
import { ECDSA } from './key-list.js'
import { shaped } from './eth-typed-shape.js'

export const ETH_SCHEME = ECDSA

/** The first byte of a payload of each type, which the browser puts there so that bytes of one kind are never hashed as another. */
export const PAYLOAD_TAGS = Object.freeze({ 'eth-transaction': 1, 'eth-personal-message': 2, 'eth-typed-data': 3 })

/** EIP-4527's data types, as Keystone's firmware takes them (it adds none). */
export const DataType = Object.freeze({ transaction: 1, typedData: 2, personalMessage: 3, typedTransaction: 4 })

/** The most message bytes the browser signs as a personal message. */
const MAX_MESSAGE_BYTES = 65_536
const EIP1559 = 0x02
const FIELDS = 9
const DOMAIN_TYPE = 'EIP712Domain'
/** The fields of an EIP-712 domain in the order the standard writes them. */
const DOMAIN_FIELDS = Object.freeze([
  { name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' },
  { name: 'verifyingContract', type: 'address' }, { name: 'salt', type: 'bytes32' }
])
const DECIMAL = /^[0-9]{1,78}$/
const HEX_NUMBER = /^0x[0-9a-fA-F]{1,64}$/

const failed = { ok: false, reason: 'failed' }
const unsupported = { ok: false, reason: 'unsupported' }
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)

export function isEthPayloadType (type) {
  return typeof type === 'string' && Object.hasOwn(PAYLOAD_TAGS, type)
}

/** The body of a payload when its first byte is the one its type names, else null. */
export function bodyOf (type, payload) {
  return payload instanceof Uint8Array && payload.length > 0 && payload[0] === PAYLOAD_TAGS[type] ? payload.subarray(1) : null
}

/** Keccak-256 of the EIP-191 message: the prefix, the length in decimal, the bytes. */
export function personalMessageDigest (message) {
  const prefix = new TextEncoder().encode(`\x19Ethereum Signed Message:\n${String(message.length)}`)
  const bytes = new Uint8Array(prefix.length + message.length)
  bytes.set(prefix)
  bytes.set(message, prefix.length)
  return keccak_256(bytes)
}

// RLP, only as far as a transaction's chain id: the top-level list and its items. Lengths take the shortest form, as the browser's
// reader requires, so there is one reading of any bytes.
function item (bytes, at, end) {
  const first = bytes[at]
  if (first === undefined || at >= end) return null
  if (first < 0x80) return { list: false, from: at, to: at + 1 }
  const base = first < 0xc0 ? 0x80 : 0xc0
  let length = first - base
  let from = at + 1
  if (length > 55) {
    const size = length - 55
    if (size > 4 || from + size > end || bytes[from] === 0) return null
    length = 0
    for (let index = 0; index < size; index += 1) length = length * 256 + bytes[from + index]
    if (length < 56) return null
    from += size
  }
  const to = from + length
  if (to > end || (first === 0x81 && bytes[from] < 0x80)) return null
  return { list: first >= 0xc0, from, to }
}

/** The items of the one RLP list `bytes[from..]` is, or null. */
function listItems (bytes, from) {
  const list = item(bytes, from, bytes.length)
  if (list === null || !list.list || list.to !== bytes.length) return null
  const items = []
  for (let at = list.from; at < list.to;) {
    const next = item(bytes, at, list.to)
    if (next === null) return null
    items.push(next)
    at = next.to
  }
  return items
}

/** The whole number an RLP byte string holds, or null for a list, a leading zero, or more than eight bytes. */
function integerAt (bytes, entry) {
  if (entry === undefined || entry.list) return null
  const value = bytes.subarray(entry.from, entry.to)
  if (value.length > 8 || (value.length > 0 && value[0] === 0)) return null
  return value.reduce((total, byte) => total * 256n + BigInt(byte), 0n)
}

/** The number a CBOR integer can carry exactly, or `unsupported` for one it cannot. */
function chainNumber (chainId) {
  return chainId <= BigInt(Number.MAX_SAFE_INTEGER) ? { ok: true, chainId: Number(chainId) } : unsupported
}

function readTransaction (body) {
  const first = body[0]
  if (first === undefined) return failed
  // 0x01 to 0x7f is an EIP-2718 type. The firmware takes 0x02 only; every other type is refused before it is asked.
  if (first >= 0x01 && first <= 0x7f && first !== EIP1559) return unsupported
  if (first !== EIP1559 && first < 0xc0) return failed
  const typed = first === EIP1559
  const items = listItems(body, typed ? 1 : 0)
  if (items === null || items.length !== FIELDS) return failed
  const chainId = integerAt(body, items[typed ? 0 : 6])
  if (chainId === null || chainId === 0n) return failed
  // A legacy transaction is signed with EIP-155: its two signature slots are empty and its sixth field is the chain id.
  if (!typed && !items.slice(7).every((slot) => !slot.list && slot.from === slot.to)) return failed
  const chain = chainNumber(chainId)
  if (!chain.ok) return chain
  // The call data (the eighth field of a typed transaction, the sixth of a legacy one): what Keystone's batch rule reads. Absent when the field is a list.
  const dataEntry = items[typed ? 7 : 5]
  const data = dataEntry === undefined || dataEntry.list ? undefined : body.subarray(dataEntry.from, dataEntry.to)
  return { ok: true, dataType: typed ? DataType.typedTransaction : DataType.transaction, signData: body, chainId: chain.chainId, digest: keccak_256(body), data }
}

/** The chain id a typed-data domain names, as the browser reads it (a number, a decimal string, or an unsigned 0x string). */
function domainChain (value) {
  if (value === undefined) return { ok: true, chainId: undefined }
  let number
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) number = BigInt(value)
  else if (typeof value === 'string' && (DECIMAL.test(value) || HEX_NUMBER.test(value))) number = BigInt(value)
  else return failed
  return number === 0n ? { ok: true, chainId: undefined } : chainNumber(number)
}

/**
 * The typed data a page sent, with its `EIP712Domain` written as the browser derives it when the page left it out: the fields of the
 * domain that are present, in the standard's order. The device is shown this JSON and hashes this domain, so it hashes what the browser
 * hashed. Anything the browser refuses is refused here too.
 */
function readTypedData (body) {
  let parsed
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(body))
  } catch {
    return failed
  }
  if (!isObject(parsed) || !isObject(parsed.types) || !isObject(parsed.domain) || !isObject(parsed.message) || typeof parsed.primaryType !== 'string') return failed
  const { types, domain, message, primaryType } = parsed
  if (primaryType === DOMAIN_TYPE || !Object.hasOwn(types, primaryType) || !Array.isArray(types[primaryType]) ) return failed
  let written = types
  if (!Object.hasOwn(types, DOMAIN_TYPE)) {
    const fields = DOMAIN_FIELDS.filter((field) => Object.hasOwn(domain, field.name))
    if (fields.length === 0 || fields.length !== Object.keys(domain).length) return failed
    written = { [DOMAIN_TYPE]: fields, ...types }
  } else if (!Array.isArray(types[DOMAIN_TYPE]) || Object.keys(domain).some((key) => !types[DOMAIN_TYPE].some((field) => field?.name === key))) {
    return failed
  }
  const chain = domainChain(domain.chainId)
  if (!chain.ok) return chain
  const read = { domain: shaped(written, DOMAIN_TYPE, domain), message: shaped(written, primaryType, message) }
  if (read.domain === undefined || read.message === undefined) return failed
  try {
    const digest = hashTypedData({ domain: read.domain, types: written, primaryType, message: read.message })
    return { ok: true, dataType: DataType.typedData, signData: new TextEncoder().encode(JSON.stringify({ types: written, primaryType, domain: read.domain, message: read.message })), chainId: chain.chainId, digest: Uint8Array.from(digest.slice(2).match(/../g), (pair) => parseInt(pair, 16)) }
  } catch {
    return failed
  }
}

/**
 * @param {string} payloadType one of `PAYLOAD_TAGS`
 * @param {Uint8Array} payload the tag byte and the body, as the browser sends them
 * @returns {{ ok: true, dataType: number, signData: Uint8Array, chainId: number | undefined, digest: Uint8Array, data?: Uint8Array } | { ok: false, reason: 'unsupported' | 'failed' }}
 * `signData` is what the device is shown, `digest` what an honest signature is over, and `data` (a transaction's only) the call data.
 */
export function readEthPayload (payloadType, payload) {
  if (!isEthPayloadType(payloadType)) return unsupported
  const body = bodyOf(payloadType, payload)
  if (body === null) return failed
  if (payloadType === 'eth-transaction') return readTransaction(body)
  if (payloadType === 'eth-typed-data') return readTypedData(body)
  if (body.length > MAX_MESSAGE_BYTES) return failed
  return { ok: true, dataType: DataType.personalMessage, signData: body, chainId: undefined, digest: personalMessageDigest(body) }
}
