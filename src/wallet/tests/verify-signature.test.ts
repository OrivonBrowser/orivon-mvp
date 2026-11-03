import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../account.js'
import { compressedPublicKey, xOnlyPublicKey } from '../keys/secp256k1.js'
import { BIP84, BIP86, MASTER_FINGERPRINT, ownAddress, privateKeyAt as btcKeyAt } from '../btc/tests/psbt-fixtures.js'
import { messagePayload } from '../btc/message-frame.js'
import { PAYLOAD_HANDLERS } from '../sign-payloads/handlers.js'
import { ETH_PAYLOAD_TAGS, ethPayload } from '../sign-payloads/eth.js'
import { encodeNostrEvent } from '../sign-payloads/nostr.js'
import { verifySignature } from '../verify-signature.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
const DIGEST = Uint8Array.from({ length: 32 }, (_unused, at) => 255 - at)
const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'
const keysOf = (key: Uint8Array): { fingerprint: number, privateKeyAt: () => Uint8Array } => ({ fingerprint: MASTER_FINGERPRINT, privateKeyAt: () => key.slice() })

async function signed (payloadType: string, scheme: string, payload: Uint8Array, key: Uint8Array = KEY, path = 'm/9\'/0\'/0\''): Promise<Uint8Array> {
  const handler = PAYLOAD_HANDLERS.get(payloadType)
  const request: SignRequest = { scheme, path, payloadType, payload, context: {} }
  const outcome = await handler?.(request, keysOf(key))
  if (outcome === undefined || !outcome.ok) throw new Error(`could not sign ${payloadType}: ${JSON.stringify(outcome)}`)
  return outcome.signature
}

const flipped = (bytes: Uint8Array, at = 3): Uint8Array => { const copy = bytes.slice(); copy[at] = (copy[at] ?? 0) ^ 1; return copy }

describe('verifying a signature against the key the browser first read', () => {
  const event = encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'hello' }) ?? new Uint8Array()
  const ethMessage = ethPayload('eth-personal-message', new TextEncoder().encode('sign in'))

  it.each([
    ['a Nostr event', 'nostr-event', SCHNORR, event, xOnlyPublicKey(KEY), xOnlyPublicKey(OTHER)],
    ['an Ethereum personal message', 'eth-personal-message', ECDSA, ethMessage, compressedPublicKey(KEY), compressedPublicKey(OTHER)],
    ['a digest signed with ECDSA', 'digest-ecdsa', ECDSA, DIGEST, compressedPublicKey(KEY), compressedPublicKey(OTHER)],
    ['a digest signed with Schnorr', 'digest-schnorr', SCHNORR, DIGEST, xOnlyPublicKey(KEY), xOnlyPublicKey(OTHER)]
  ])('accepts %s from the key it was read for, and refuses it for another key', async (_name, payloadType, scheme, payload, publicKey, otherKey) => {
    const signature = await signed(payloadType, scheme, payload)
    expect(await verifySignature({ scheme, payloadType, payload, publicKey, signature })).toBe('valid')
    expect(await verifySignature({ scheme, payloadType, payload, publicKey: otherKey, signature })).toBe('invalid')
  })

  it.each([
    ['a Nostr event', 'nostr-event', SCHNORR, event, xOnlyPublicKey(KEY)],
    ['an Ethereum personal message', 'eth-personal-message', ECDSA, ethMessage, compressedPublicKey(KEY)],
    ['a digest signed with ECDSA', 'digest-ecdsa', ECDSA, DIGEST, compressedPublicKey(KEY)]
  ])('refuses a changed signature, a changed payload and a truncated signature of %s', async (_name, payloadType, scheme, payload, publicKey) => {
    const signature = await signed(payloadType, scheme, payload)
    expect(await verifySignature({ scheme, payloadType, payload, publicKey, signature: flipped(signature) })).toBe('invalid')
    expect(await verifySignature({ scheme, payloadType, payload: flipped(payload, payload.length - 1), publicKey, signature })).not.toBe('valid')
    expect(await verifySignature({ scheme, payloadType, payload, publicKey, signature: signature.slice(0, signature.length - 1) })).toBe('invalid')
    expect(await verifySignature({ scheme, payloadType, payload, publicKey, signature: new Uint8Array() })).toBe('invalid')
  })

  it('refuses an ECDSA signature whose recovery id names another key, though r and s verify', async () => {
    const signature = await signed('digest-ecdsa', ECDSA, DIGEST)
    const other = signature.slice()
    other[64] = (signature[64] ?? 0) === 0 ? 1 : 0
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'digest-ecdsa', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature: other })).toBe('invalid')
    other[64] = 2
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'digest-ecdsa', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature: other })).toBe('invalid')
  })

  it('refuses a public key that is the wrong length for its curve or not a point on it, whatever the signature', async () => {
    const signature = await signed('digest-ecdsa', ECDSA, DIGEST)
    for (const publicKey of [new Uint8Array(32), new Uint8Array(33), compressedPublicKey(KEY).slice(0, 32), Uint8Array.of(...compressedPublicKey(KEY), 0)]) {
      expect(await verifySignature({ scheme: ECDSA, payloadType: 'digest-ecdsa', payload: DIGEST, publicKey, signature })).toBe('invalid')
    }
    const schnorrSignature = await signed('digest-schnorr', SCHNORR, DIGEST)
    for (const publicKey of [new Uint8Array(32), compressedPublicKey(KEY), xOnlyPublicKey(KEY).slice(0, 31)]) {
      expect(await verifySignature({ scheme: SCHNORR, payloadType: 'digest-schnorr', payload: DIGEST, publicKey, signature: schnorrSignature })).toBe('invalid')
    }
  })

  it('computes the digest from the payload it sent: an Ethereum message signed under another prefix, or a Nostr id for another event, is refused', async () => {
    const signature = await signed('eth-personal-message', ECDSA, ethMessage)
    const otherMessage = ethPayload('eth-personal-message', new TextEncoder().encode('sign out'))
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'eth-personal-message', payload: otherMessage, publicKey: compressedPublicKey(KEY), signature })).toBe('invalid')
    const wrongTag = Uint8Array.of(ETH_PAYLOAD_TAGS['eth-transaction'], ...ethMessage.slice(1))
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'eth-personal-message', payload: wrongTag, publicKey: compressedPublicKey(KEY), signature })).toBe('invalid')
    const other = encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'goodbye' }) ?? new Uint8Array()
    const eventSignature = await signed('nostr-event', SCHNORR, event)
    expect(await verifySignature({ scheme: SCHNORR, payloadType: 'nostr-event', payload: other, publicKey: xOnlyPublicKey(KEY), signature: eventSignature })).toBe('invalid')
  })

  it('verifies a BIP-322 message for the address the key pays to, and refuses it for another key or another address', async () => {
    const path = BIP84(0)
    const key = btcKeyAt(path)
    const address = ownAddress(path, 'p2wpkh')
    const payload = messagePayload(address, new TextEncoder().encode('I own this'))
    const signature = await signed('btc-bip322', ECDSA, payload, key, path)
    const publicKey = compressedPublicKey(key)
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'btc-bip322', payload, publicKey, signature })).toBe('valid')
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'btc-bip322', payload, publicKey: compressedPublicKey(btcKeyAt(BIP84(1))), signature })).toBe('invalid')
    const elsewhere = messagePayload(ownAddress(BIP84(1), 'p2wpkh'), new TextEncoder().encode('I own this'))
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'btc-bip322', payload: elsewhere, publicKey, signature })).toBe('invalid')
  })

  it('verifies a BIP-322 message of a Taproot key', async () => {
    const path = BIP86(0)
    const key = btcKeyAt(path)
    const payload = messagePayload(ownAddress(path, 'p2tr'), new TextEncoder().encode('I own this'))
    const signature = await signed('btc-bip322', SCHNORR, payload, key, path)
    expect(await verifySignature({ scheme: SCHNORR, payloadType: 'btc-bip322', payload, publicKey: xOnlyPublicKey(key), signature })).toBe('valid')
    expect(await verifySignature({ scheme: SCHNORR, payloadType: 'btc-bip322', payload, publicKey: xOnlyPublicKey(btcKeyAt(BIP86(1))), signature })).toBe('invalid')
  })

  it('cannot verify a PSBT, a scheme it does not know or a payload type it has no reading of, and says so rather than passing it', async () => {
    const signature = new Uint8Array(64).fill(7)
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'btc-psbt', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature })).toBe('unverifiable')
    expect(await verifySignature({ scheme: 'ed25519', payloadType: 'digest-ecdsa', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature })).toBe('unverifiable')
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'made-up', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature })).toBe('unverifiable')
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'constructor', payload: DIGEST, publicKey: compressedPublicKey(KEY), signature })).toBe('unverifiable')
  })

  it('refuses a payload that is not a valid one of its type, which an Account should not have signed', async () => {
    const signature = await signed('digest-ecdsa', ECDSA, DIGEST)
    expect(await verifySignature({ scheme: ECDSA, payloadType: 'digest-ecdsa', payload: DIGEST.slice(0, 31), publicKey: compressedPublicKey(KEY), signature })).toBe('invalid')
    expect(await verifySignature({ scheme: SCHNORR, payloadType: 'nostr-event', payload: new TextEncoder().encode('{}'), publicKey: xOnlyPublicKey(KEY), signature: new Uint8Array(64) })).toBe('invalid')
  })
})
