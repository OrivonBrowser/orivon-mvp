// The Crypto of NOSTR_0_1. It holds no key: it names the keys it needs, writes a signing request the Account can
// sign, assembles the signed event, and builds the private-message requests an Account's cipher operation answers.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import type { StandardCode } from '../../contracts/index.js'
import { CIPHER_SCHEME, type CipherRequest, type CipherResult, type Refused } from '../account.js'
import type { DerivationListInfo } from '../address-list.js'
import type { AddressRequest, CryptoOperation, CryptoProvider, CryptoRefusal, CryptoRequires, FinishResult, PlainValue, PrepareResult, SigningSource } from '../crypto.js'
import { encodeNostrEvent, NOSTR_EVENT, nostrEventDigest, nostrEventId, parseNostrEvent, type NostrEventFields } from '../sign-payloads/nostr.js'
import { MAX_PAYLOAD_CHARS, MAX_PLAINTEXT_BYTES, MIN_PAYLOAD_CHARS } from './nip44.js'
import { bytesOfHex, hexOf, npubOf, publicKeyOfNpub } from './npub.js'

export const NOSTR_CODE: StandardCode = 'NOSTR_0_1'
export const NOSTR_SCHEME = 'secp256k1-schnorr'

export const NOSTR_REQUIRES: CryptoRequires = {
  scheme: NOSTR_SCHEME,
  capabilities: ['sign', CIPHER_SCHEME],
  keyList: ['m/44\'/1237\'/{*}']
}

export const NIP06_LABEL = 'Nostr (NIP-06)'
export const NIP06_TEMPLATE = 'm/44\'/1237\'/{i}\'/0/0'

/** The list of NIP-06, the key of the first account being the one `m/44'/1237'/0'/0/0` that Nostr clients derive from a phrase. */
export function nip06List (id: string): DerivationListInfo {
  return { id, code: NOSTR_CODE, label: NIP06_LABEL, kind: 'derivation', pathTemplate: NIP06_TEMPLATE }
}

const refused = (reason: CryptoRefusal): { readonly ok: false, readonly reason: CryptoRefusal } => ({ ok: false, reason })

/** The x-only key of a key an Account gives for the schnorr scheme: 32 bytes, or 33 with the prefix of a compressed key. Null when it is not a point of the curve. */
export function xOnlyOf (publicKey: Uint8Array): Uint8Array | null {
  if (!(publicKey instanceof Uint8Array) || (publicKey.length !== 32 && publicKey.length !== 33)) return null
  const compressed = publicKey.length === 32 ? Uint8Array.of(2, ...publicKey) : publicKey
  try {
    secp256k1.ProjectivePoint.fromHex(compressed).assertValidity()
  } catch {
    return null
  }
  return compressed.slice(1)
}

/** What `getPublicKey` answers for a key: both spellings of it, or null when the key is not valid. */
export function nostrKeyAnswer (publicKey: Uint8Array): { readonly hex: string, readonly npub: string } | null {
  const key = xOnlyOf(publicKey)
  const npub = key === null ? null : npubOf(key)
  return key === null || npub === null ? null : { hex: hexOf(key), npub }
}

/** The event of a `signEvent` call, whose field is `createdAt` because the module language has no underscore in a name; null for anything but exactly the four fields. */
function eventOfCall (value: unknown): NostrEventFields | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || Object.hasOwn(value, 'created_at')) return null
  const { createdAt, ...rest } = value as Record<string, unknown>
  return Object.hasOwn(value, 'createdAt') ? parseNostrEvent({ created_at: createdAt, ...rest }) : null
}

/** What `prepare` keeps for `finish`: the key the event is signed under and the event. */
function carryOf (carry: PlainValue | undefined): { readonly pubkey: string, readonly event: NostrEventFields } | null {
  if (typeof carry !== 'object' || carry === null || carry instanceof Uint8Array || Array.isArray(carry)) return null
  const event = parseNostrEvent((carry as { readonly event?: unknown }).event)
  const pubkey = (carry as { readonly pubkey?: unknown }).pubkey
  return event !== null && typeof pubkey === 'string' && bytesOfHex(pubkey, 32) !== null && pubkey === pubkey.toLowerCase() ? { pubkey, event } : null
}

/**
 * Whether an Account's answer to a Nostr request is the Schnorr signature of the event's id by the x-only `publicKey` the request was prepared for: exactly 64 bytes that verify over the id the
 * payload's event has under that key. The wallet asks it of every answer, whoever prepared the request, so an installed Crypto never sees an answer another key gave; this Crypto's `finish` asks the same.
 */
export async function nostrAnswerHolds (payload: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (!(signature instanceof Uint8Array) || signature.length !== 64) return false
  const id = await nostrEventDigest(payload, publicKey)
  try {
    return id !== null && schnorr.verify(signature, id, publicKey)
  } catch {
    return false
  }
}

export function createNostrCrypto (): CryptoProvider {
  return {
    code: NOSTR_CODE,
    requires: NOSTR_REQUIRES,

    addressFromKey (publicKey: Uint8Array, _request: AddressRequest): Promise<string | null> {
      return Promise.resolve(nostrKeyAnswer(publicKey)?.npub ?? null)
    },

    prepare (operation: CryptoOperation, from: SigningSource): Promise<PrepareResult> {
      if (operation.name !== 'signEvent') return Promise.resolve(refused('unsupported-operation'))
      const event = operation.args.length === 1 ? eventOfCall(operation.args[0]) : null
      const payload = event === null ? null : encodeNostrEvent(event)
      const key = publicKeyOfNpub(from.address)
      if (payload === null || event === null || key === null || from.scheme !== NOSTR_SCHEME) return Promise.resolve(refused('bad-arguments'))
      return Promise.resolve({
        ok: true,
        request: { scheme: NOSTR_SCHEME, path: from.path, payloadType: NOSTR_EVENT, payload, context: {} },
        carry: { pubkey: hexOf(key), event }
      })
    },

    async finish (operation: CryptoOperation, carry: PlainValue | undefined, signature: Uint8Array): Promise<FinishResult> {
      if (operation.name !== 'signEvent') return refused('unsupported-operation')
      const kept = carryOf(carry)
      const payload = kept === null ? null : encodeNostrEvent(kept.event)
      const key = kept === null ? null : bytesOfHex(kept.pubkey, 32)
      if (kept === null || payload === null || key === null || !await nostrAnswerHolds(payload, key, signature)) return refused('failed')
      const id = await nostrEventId(kept.event, kept.pubkey)
      return { ok: true, result: { id, pubkey: kept.pubkey, createdAt: kept.event.created_at, kind: kept.event.kind, tags: kept.event.tags, content: kept.event.content, sig: hexOf(signature) } }
    }
  }
}

export type CipherPrepared = { readonly ok: true, readonly request: CipherRequest } | { readonly ok: false, readonly reason: CryptoRefusal }

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const wellFormed = (text: string): boolean => !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text)

/**
 * The request an Account's cipher operation answers for `nip44Encrypt(peer, text)` or `nip44Decrypt(peer, payload)`,
 * with the path of the site's address. The Account holds the conversation key, so the Crypto only checks the shape.
 */
export function prepareNostrCipher (operation: CryptoOperation, from: SigningSource): CipherPrepared {
  const direction = operation.name === 'nip44Encrypt' ? 'encrypt' : operation.name === 'nip44Decrypt' ? 'decrypt' : null
  if (direction === null) return refused('unsupported-operation')
  const [peer, text] = operation.args
  const peerPublicKey = operation.args.length === 2 ? bytesOfHex(peer, 32) : null
  if (peerPublicKey === null || typeof text !== 'string' || from.scheme !== NOSTR_SCHEME) return refused('bad-arguments')
  if (direction === 'encrypt') {
    const payload = new TextEncoder().encode(text)
    if (!wellFormed(text) || payload.length < 1 || payload.length > MAX_PLAINTEXT_BYTES) return refused('bad-arguments')
    return { ok: true, request: { scheme: CIPHER_SCHEME, direction, path: from.path, peerPublicKey, payload } }
  }
  if (text.length < MIN_PAYLOAD_CHARS || text.length > MAX_PAYLOAD_CHARS || !BASE64.test(text)) return refused('bad-arguments')
  return { ok: true, request: { scheme: CIPHER_SCHEME, direction, path: from.path, peerPublicKey, payload: new TextEncoder().encode(text) } }
}

/** The answer of `nip44Encrypt` or `nip44Decrypt` from the Account's result: the payload as text, or the plaintext, which must be text the Account was allowed to return. */
export function finishNostrCipher (operation: CryptoOperation, result: Exclude<CipherResult, Refused>): FinishResult {
  const direction = operation.name === 'nip44Encrypt' ? 'encrypt' : operation.name === 'nip44Decrypt' ? 'decrypt' : null
  if (direction === null) return refused('unsupported-operation')
  if (direction !== result.direction) return refused('failed')
  const bytes = result.direction === 'encrypt' ? result.ciphertext : result.plaintext
  if (!(bytes instanceof Uint8Array)) return refused('failed')
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    if (direction === 'encrypt') {
      return text.length >= MIN_PAYLOAD_CHARS && text.length <= MAX_PAYLOAD_CHARS && BASE64.test(text) ? { ok: true, result: text } : refused('failed')
    }
    return bytes.length >= 1 && bytes.length <= MAX_PLAINTEXT_BYTES ? { ok: true, result: text } : refused('failed')
  } catch {
    return refused('failed')
  }
}
