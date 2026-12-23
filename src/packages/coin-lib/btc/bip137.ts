// BIP-137 message signatures: the format Bitcoin Core's `signmessage` writes and `verifymessage` reads, for the three single-key address types
// that hold a legacy key (P2PKH, P2SH-wrapped P2WPKH and P2WPKH). The signature is 65 bytes, a header then r and s, and the header says
// which address type the signer meant and which of the key's two points the signature recovers.
import { secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import type { SignRequest } from '../../../wallet/account.js'
import { concat, decodeAddress, hash160, scriptKind, scriptOfKey } from './btc-address.js'
import { coinOf, ECDSA_SCHEME } from './btc-paths.js'
import { readMessagePayload } from './message-frame.js'
import { pathSegments } from './psbt-inspect.js'

export type Bip137Kind = 'p2pkh' | 'p2sh' | 'p2wpkh'

/** The lowest header of each address type: the recovery id (0 to 3) is added to it. */
export const HEADER_BASE: Readonly<Record<Bip137Kind, number>> = { p2pkh: 31, p2sh: 35, p2wpkh: 39 }
export const BIP137_SIGNATURE_BYTES = 65
const RECOVERY_IDS = 4
const HARDENED = 0x80000000
const MAGIC = new TextEncoder().encode('Bitcoin Signed Message:\n')

/** The address type a key of each BIP purpose pays to: BIP-44 is P2PKH, BIP-49 is P2SH of a P2WPKH script and BIP-84 is P2WPKH. */
export const KIND_OF_MESSAGE_PURPOSE: Readonly<Record<number, Bip137Kind>> = { 44: 'p2pkh', 49: 'p2sh', 84: 'p2wpkh' }

const hash256 = (bytes: Uint8Array): Uint8Array => sha256(sha256(bytes))

/** A byte string behind its length as Bitcoin writes it (a compact size). */
function withLength (bytes: Uint8Array): Uint8Array {
  const length = bytes.length
  const prefix = length < 0xfd ? [length] : length <= 0xffff ? [0xfd, length & 0xff, length >> 8] : [0xfe, length & 0xff, (length >> 8) & 0xff, (length >> 16) & 0xff, (length >>> 24) & 0xff]
  return concat(Uint8Array.from(prefix), bytes)
}

/** What a BIP-137 signature signs: the double SHA-256 of the length-prefixed magic text and the length-prefixed message. */
export function messageDigest (message: Uint8Array): Uint8Array {
  return hash256(concat(withLength(MAGIC), withLength(message)))
}

/** The output script of a compressed key in the shape of `kind`, or null for a key that is not compressed. */
export function scriptOfKind (publicKey: Uint8Array, kind: Bip137Kind): Uint8Array | null {
  if (kind === 'p2wpkh') return scriptOfKey(publicKey, 'p2wpkh')
  if (publicKey.length !== 33 || (publicKey[0] !== 2 && publicKey[0] !== 3)) return null
  if (kind === 'p2pkh') return concat(Uint8Array.of(0x76, 0xa9, 0x14), hash160(publicKey), Uint8Array.of(0x88, 0xac))
  return concat(Uint8Array.of(0xa9, 0x14), hash160(concat(Uint8Array.of(0x00, 0x14), hash160(publicKey))), Uint8Array.of(0x87))
}

export interface MessageRequest {
  /** The address type the request names, which the path's purpose must agree with. */
  readonly kind: Bip137Kind
  /** The output script of that address: what the key at the path must pay to. */
  readonly script: Uint8Array
  readonly message: Uint8Array
}

export type MessageRead = ({ readonly ok: true } & MessageRequest) | { readonly ok: false, readonly reason: 'unsupported' | 'unreadable' | 'path' }

/** The purpose and coin type of a BIP-44, BIP-49 or BIP-84 key path (`m/purpose'/coin'/account'/chain/index`), or null for any other path. */
function messagePathParts (path: string): { readonly purpose: number, readonly coin: number } | null {
  const segments = pathSegments(path)
  if (segments === null || segments.length !== 5) return null
  const [purpose, coin, account, chain, index] = segments as [number, number, number, number, number]
  if (purpose < HARDENED || !Object.hasOwn(KIND_OF_MESSAGE_PURPOSE, purpose - HARDENED) || (coin !== HARDENED && coin !== HARDENED + 1)) return null
  if (account < HARDENED || chain > 1 || index >= HARDENED) return null
  return { purpose: purpose - HARDENED, coin: coin - HARDENED }
}

/**
 * What a BIP-137 request asks, when it is well formed: an address of one of the three types, a message, a key path of the same type on the
 * address's own network, and the ECDSA scheme. A Taproot address has no BIP-137 signature and is `unsupported`; every other refusal is the
 * request's own (`unreadable` for the bytes, `path` for a key that is not the one for that address).
 */
export function readMessageRequest (request: Pick<SignRequest, 'scheme' | 'path' | 'payload'>): MessageRead {
  const frame = readMessagePayload(request.payload)
  const decoded = frame === null ? null : decodeAddress(frame.address)
  if (frame === null || decoded === null) return { ok: false, reason: 'unreadable' }
  const shape = scriptKind(decoded.script)
  if (shape === 'p2tr') return { ok: false, reason: 'unsupported' }
  if (shape !== 'p2pkh' && shape !== 'p2sh' && shape !== 'p2wpkh') return { ok: false, reason: 'unreadable' }
  const parts = messagePathParts(request.path)
  if (parts === null || request.scheme !== ECDSA_SCHEME || KIND_OF_MESSAGE_PURPOSE[parts.purpose] !== shape || parts.coin !== coinOf(decoded.network)) return { ok: false, reason: 'path' }
  return { ok: true, kind: shape, script: decoded.script, message: frame.message }
}

/** Whether a key pays to `script` in the shape of `kind`. */
export function keyPaysTo (publicKey: Uint8Array, kind: Bip137Kind, script: Uint8Array): boolean {
  const own = scriptOfKind(publicKey, kind)
  return own !== null && own.length === script.length && own.every((byte, at) => byte === script[at])
}

/** The 65 bytes of a BIP-137 signature from an ECDSA signature of `messageDigest(message)`: the header of `kind` for its recovery id, then r and s. */
export function messageSignature (kind: Bip137Kind, signature: { readonly compact: Uint8Array, readonly recovery: number }): Uint8Array {
  return concat(Uint8Array.of(HEADER_BASE[kind] + signature.recovery), signature.compact)
}

/**
 * Whether `signature` is the BIP-137 signature of `message` by `publicKey` (33 bytes) under the header range of `kind`: 65 bytes, a header
 * naming a recovery id, a low S, and the key those bytes recover is `publicKey`.
 */
export function signature137Holds (message: Uint8Array, kind: Bip137Kind, publicKey: Uint8Array, signature: unknown): boolean {
  if (!(signature instanceof Uint8Array) || signature.length !== BIP137_SIGNATURE_BYTES) return false
  const recovery = (signature[0] ?? 0) - HEADER_BASE[kind]
  if (recovery < 0 || recovery >= RECOVERY_IDS) return false
  try {
    const digest = messageDigest(message)
    const compact = signature.slice(1)
    if (!secp256k1.verify(compact, digest, publicKey, { prehash: false, lowS: true })) return false
    const found = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
    return found.length === publicKey.length && found.every((byte, at) => byte === publicKey[at])
  } catch {
    return false
  }
}
