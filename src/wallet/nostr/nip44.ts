// NIP-44 version 2: the conversation key, the message keys, padding, and the payload. Pure functions over bytes.
import { chacha20 } from '@noble/ciphers/chacha'
import { secp256k1 } from '@noble/curves/secp256k1'
import { expand, extract } from '@noble/hashes/hkdf.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base64 } from '@scure/base'
import type { CipherRequest } from '../account.js'

/** Why a call failed. The error carries this word and nothing taken from a key or a text. */
export type Nip44Failure =
  | 'bad-secret-key' | 'bad-public-key' | 'bad-length' | 'bad-payload'
  | 'unsupported-version' | 'bad-mac' | 'bad-padding' | 'bad-text'

export class Nip44Error extends Error {
  constructor (readonly reason: Nip44Failure) {
    super(`NIP-44: ${reason}`)
    this.name = 'Nip44Error'
  }
}

/** The longest plaintext, in bytes. A longer one needs the extended length prefix, which is not offered. */
export const MAX_PLAINTEXT_BYTES = 65_535
export const MIN_PAYLOAD_CHARS = 132
export const MAX_PAYLOAD_CHARS = 87_472
const MIN_DECODED_BYTES = 99
const MAX_DECODED_BYTES = 65_603
const VERSION = 2
const KEY_BYTES = 32
const MAC_BYTES = 32
const SALT = new TextEncoder().encode('nip44-v2')

export interface MessageKeys {
  readonly chachaKey: Uint8Array
  readonly chachaNonce: Uint8Array
  readonly hmacKey: Uint8Array
}

const refuse = (reason: Nip44Failure): never => { throw new Nip44Error(reason) }

function isBytes (value: unknown, length: number): value is Uint8Array {
  return value instanceof Uint8Array && value.length === length
}

/** The x coordinate of the shared point, hashed with HKDF-extract. The same key results when the roles are swapped. */
export function conversationKey (privateKey: Uint8Array, peerPublicKey: Uint8Array): Uint8Array {
  if (!isBytes(privateKey, KEY_BYTES) || !secp256k1.utils.isValidPrivateKey(privateKey)) return refuse('bad-secret-key')
  if (!isBytes(peerPublicKey, KEY_BYTES)) return refuse('bad-public-key')
  let shared: Uint8Array
  try {
    shared = secp256k1.getSharedSecret(privateKey, join(Uint8Array.of(2), peerPublicKey), true)
  } catch {
    return refuse('bad-public-key')
  }
  const x = shared.slice(1)
  shared.fill(0)
  try {
    return extract(sha256, x, SALT)
  } finally {
    x.fill(0)
  }
}

/** The keys of one message. The caller zeroes the three buffers, which are views of one. */
export function messageKeys (key: Uint8Array, nonce: Uint8Array): MessageKeys {
  if (!isBytes(key, KEY_BYTES) || !isBytes(nonce, KEY_BYTES)) return refuse('bad-length')
  const okm = expand(sha256, key, nonce, 76)
  return { chachaKey: okm.subarray(0, 32), chachaNonce: okm.subarray(32, 44), hmacKey: okm.subarray(44, 76) }
}

/** The padded length for `length` bytes: 32, then a multiple of 32 up to 256, then of an eighth of the next power of two. The sums hold to 2^32 - 1; `encrypt` takes 65535. */
export function paddedLength (length: number): number {
  if (!Number.isInteger(length) || length < 1 || length > 0xffff_ffff) return refuse('bad-length')
  if (length <= 32) return 32
  const nextPower = 2 ** (32 - Math.clz32(length - 1))
  const chunk = nextPower <= 256 ? 32 : nextPower / 8
  return chunk * (Math.floor((length - 1) / chunk) + 1)
}

function pad (plaintext: Uint8Array): Uint8Array {
  const length = plaintext.length
  const padded = new Uint8Array(2 + paddedLength(length))
  new DataView(padded.buffer).setUint16(0, length)
  padded.set(plaintext, 2)
  return padded
}

function unpad (padded: Uint8Array): Uint8Array {
  if (padded.length < 2) return refuse('bad-padding')
  const length = new DataView(padded.buffer, padded.byteOffset, padded.byteLength).getUint16(0)
  if (length === 0 || padded.length !== 2 + paddedLength(length)) return refuse('bad-padding')
  return padded.slice(2, 2 + length)
}

/** Text that is not valid UTF-8 is refused, so a payload always holds a string. */
function utf8 (bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return refuse('bad-text')
  }
}

function join (...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

function macOf (hmacKey: Uint8Array, nonce: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  return hmac(sha256, hmacKey, join(nonce, ciphertext))
}

/** Compares without stopping at the first difference. */
function sameBytes (a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let difference = 0
  for (let i = 0; i < a.length; i += 1) difference |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return difference === 0
}

/** The payload, as ASCII bytes, of a UTF-8 plaintext of 1 to 65535 bytes. `nonce` is 32 fresh random bytes unless a test gives one. */
export function encrypt (plaintext: Uint8Array, key: Uint8Array, nonce?: Uint8Array): Uint8Array {
  if (!(plaintext instanceof Uint8Array) || plaintext.length < 1 || plaintext.length > MAX_PLAINTEXT_BYTES) return refuse('bad-length')
  utf8(plaintext)
  const used = nonce ?? globalThis.crypto.getRandomValues(new Uint8Array(KEY_BYTES))
  const keys = messageKeys(key, used)
  const padded = pad(plaintext)
  try {
    const ciphertext = chacha20(keys.chachaKey, keys.chachaNonce, padded)
    const mac = macOf(keys.hmacKey, used, ciphertext)
    return new TextEncoder().encode(base64.encode(join(Uint8Array.of(VERSION), used, ciphertext, mac)))
  } finally {
    padded.fill(0)
    keys.chachaKey.fill(0)
    keys.chachaNonce.fill(0)
    keys.hmacKey.fill(0)
  }
}

function decode (payload: Uint8Array): Uint8Array {
  if (!(payload instanceof Uint8Array) || payload.length > MAX_PAYLOAD_CHARS) return refuse('bad-payload')
  if (payload[0] === 0x23) return refuse('unsupported-version')
  if (payload.length < MIN_PAYLOAD_CHARS) return refuse('bad-payload')
  let data: Uint8Array
  try {
    data = base64.decode(new TextDecoder('utf-8', { fatal: true }).decode(payload))
  } catch {
    return refuse('bad-payload')
  }
  if (data.length < MIN_DECODED_BYTES || data.length > MAX_DECODED_BYTES) return refuse('bad-payload')
  return data[0] === VERSION ? data : refuse('unsupported-version')
}

/** Whether `payload` is shaped like a version 2 payload: ASCII base64 of a length the format allows whose first byte is the version. Nothing is checked of the MAC, which needs the key. */
export function hasPayloadShape (payload: Uint8Array): boolean {
  try {
    decode(payload)
    return true
  } catch {
    return false
  }
}

/** The UTF-8 plaintext of an ASCII payload, once its MAC and padding are right. */
export function decrypt (payload: Uint8Array, key: Uint8Array): Uint8Array {
  const data = decode(payload)
  const nonce = data.subarray(1, 33)
  const ciphertext = data.subarray(33, data.length - MAC_BYTES)
  const keys = messageKeys(key, nonce)
  let padded: Uint8Array | undefined
  try {
    if (!sameBytes(macOf(keys.hmacKey, nonce, ciphertext), data.subarray(data.length - MAC_BYTES))) return refuse('bad-mac')
    padded = chacha20(keys.chachaKey, keys.chachaNonce, ciphertext)
    const plaintext = unpad(padded)
    utf8(plaintext)
    return plaintext
  } finally {
    padded?.fill(0)
    keys.chachaKey.fill(0)
    keys.chachaNonce.fill(0)
    keys.hmacKey.fill(0)
  }
}

/**
 * One cipher call of an Account: the conversation key is computed here from `privateKey` and the peer's key, used, and
 * zeroed before the text is returned. Encrypt takes the UTF-8 plaintext and gives the payload's ASCII bytes; decrypt
 * takes those bytes and gives the plaintext.
 */
export function cipher (privateKey: Uint8Array, request: Pick<CipherRequest, 'direction' | 'peerPublicKey' | 'payload'>, nonce?: Uint8Array): Uint8Array {
  const key = conversationKey(privateKey, request.peerPublicKey)
  try {
    return request.direction === 'encrypt' ? encrypt(request.payload, key, nonce) : decrypt(request.payload, key)
  } finally {
    key.fill(0)
  }
}
