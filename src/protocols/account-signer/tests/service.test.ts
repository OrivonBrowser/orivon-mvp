import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { mnemonicToEntropy } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import keyVectors from '../../../wallet/keys/key-vectors.json'
import { addressOfPublicKey } from '../../../wallet/sign-payloads/eth-address.js'
import { ethPayload, personalMessageDigest } from '../../../wallet/sign-payloads/eth.js'
import { encodeNostrEvent } from '../../../wallet/sign-payloads/nostr.js'
import type { SignerJob, SignerReply } from '../protocol.js'
import { SignerService, wipeReply } from '../service.js'

const handedKeys: Uint8Array[] = []
const heldSeeds: Uint8Array[] = []

vi.mock('../../../wallet/keys/hd.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../wallet/keys/hd.js')>()
  return {
    ...original,
    derivePrivateKey: (seed: Uint8Array, path: string) => {
      const key = original.derivePrivateKey(seed, path)
      if (key !== null) handedKeys.push(key)
      return key
    }
  }
})

vi.mock('../../../wallet/keys/mnemonic.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../wallet/keys/mnemonic.js')>()
  return {
    ...original,
    seedFromPhrase: (...args: Parameters<typeof original.seedFromPhrase>) => {
      const made = original.seedFromPhrase(...args)
      if (made !== null) heldSeeds.push(made.seed)
      return made
    }
  }
})

const HARDHAT = 'test test test test test test test test test test test junk'
const ABANDON = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about'
const NIP06 = 'leader monkey parrot ring guide accident before fence cannon height naive bean'
const entropyOf = (phrase: string): string => bytesToHex(mnemonicToEntropy(phrase, wordlist))
const rows = keyVectors.derivations as Array<Record<string, string>>
const rowFor = (phrase: string, path: string): Record<string, string> => {
  const row = rows.find((each) => each['phrase'] === phrase && each['path'] === path)
  if (row === undefined) throw new Error(`no vector for ${path}`)
  return row
}

const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'
const getKey = (scheme: string, path: string): SignerJob => ({ kind: 'get-key', scheme, path })
const sign = (scheme: string, path: string, payloadType: string, payload: Uint8Array): SignerJob => ({ kind: 'sign', scheme, path, payloadType, payload, context: {} })
const okResult = <K extends 'get-key' | 'sign' | 'nip44'>(reply: SignerReply, kind: K): Extract<Extract<SignerReply, { ok: true }>['result'], { kind: K }> => {
  if (!reply.ok || reply.result.kind !== kind) throw new Error(`expected ${kind}, got ${JSON.stringify(reply, (_key, value: unknown) => value instanceof Uint8Array ? bytesToHex(value) : value)}`)
  return reply.result as Extract<Extract<SignerReply, { ok: true }>['result'], { kind: K }>
}

let service: SignerService
beforeEach(() => {
  handedKeys.length = 0
  heldSeeds.length = 0
  service = new SignerService()
})

describe('the public key it answers', () => {
  it('is the published key of BIP-84, BIP-86, NIP-06 and the Hardhat account', async () => {
    service.unlock('abandon', entropyOf(ABANDON))
    service.unlock('nip06', entropyOf(NIP06))
    service.unlock('hardhat', entropyOf(HARDHAT))
    const bip84 = rowFor(ABANDON, 'm/84\'/0\'/0\'/0/0')
    expect(bytesToHex(okResult(await service.request('abandon', getKey(ECDSA, bip84['path'] ?? '')), 'get-key').publicKey)).toBe(bip84['publicKey'])
    const bip86 = rowFor(ABANDON, 'm/86\'/0\'/0\'/0/0')
    expect(bytesToHex(okResult(await service.request('abandon', getKey(SCHNORR, bip86['path'] ?? '')), 'get-key').publicKey)).toBe(bip86['xOnlyPublicKey'])
    const nostr = rowFor(NIP06, 'm/44\'/1237\'/0\'/0/0')
    expect(bytesToHex(okResult(await service.request('nip06', getKey(SCHNORR, nostr['path'] ?? '')), 'get-key').publicKey)).toBe(nostr['xOnlyPublicKey'])
    const hardhat = rowFor(HARDHAT, 'm/44\'/60\'/0\'/0/0')
    const key = okResult(await service.request('hardhat', getKey(ECDSA, hardhat['path'] ?? '')), 'get-key').publicKey
    expect(key).toEqual(secp256k1.getPublicKey(hexToBytes(hardhat['privateKey'] ?? ''), true))
    expect(bytesToHex(addressOfPublicKey(key) ?? new Uint8Array())).toBe((hardhat['address'] ?? '').slice(2).toLowerCase())
  })

  it('is refused for a scheme it has no key for and a path that is not one', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    expect(await service.request('a', getKey('ed25519', 'm/0'))).toEqual({ ok: false, reason: 'unsupported' })
    for (const path of ['m/044\'', 'm/2147483648', 'x', 'm/0\'/', 'm//1']) expect(await service.request('a', getKey(ECDSA, path)), path).toEqual({ ok: false, reason: 'path-not-served' })
  })
})

describe('a signature', () => {
  it('over a digest verifies for ECDSA and Schnorr outside the paths a built-in list serves', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    const digest = Uint8Array.from({ length: 32 }, (_, at) => at + 1)
    const path = 'm/9999\'/0\'/0/0'
    const ecdsa = okResult(await service.request('a', sign(ECDSA, path, 'digest-ecdsa', digest)), 'sign').signature
    const ecdsaKey = okResult(await service.request('a', getKey(ECDSA, path)), 'get-key').publicKey
    expect(ecdsa).toHaveLength(65)
    expect(secp256k1.verify(ecdsa.slice(0, 64), digest, ecdsaKey)).toBe(true)
    expect(secp256k1.Signature.fromCompact(ecdsa.slice(0, 64)).addRecoveryBit(ecdsa[64] ?? 0).recoverPublicKey(digest).toRawBytes(true)).toEqual(ecdsaKey)
    const schnorrSignature = okResult(await service.request('a', sign(SCHNORR, path, 'digest-schnorr', digest)), 'sign').signature
    const schnorrKey = okResult(await service.request('a', getKey(SCHNORR, path)), 'get-key').publicKey
    expect(schnorrSignature).toHaveLength(64)
    expect(schnorr.verify(schnorrSignature, digest, schnorrKey)).toBe(true)
  })

  it('refuses a digest under every path a built-in list serves, and one that is not 32 bytes', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    const digest = new Uint8Array(32).fill(7)
    for (const path of ['m/44\'/60\'/0\'/0/0', 'm/44\'/60\'/3\'/0/0', 'm/44\'/1237\'/0\'/0/0', 'm/84\'/0\'/0\'/0/0', 'm/84\'/1\'/0\'/1/4', 'm/86\'/0\'/0\'/0/0']) {
      expect(await service.request('a', sign(ECDSA, path, 'digest-ecdsa', digest)), path).toMatchObject({ ok: false, reason: 'path-not-served' })
      expect(await service.request('a', sign(SCHNORR, path, 'digest-schnorr', digest)), path).toMatchObject({ ok: false, reason: 'path-not-served' })
    }
    expect(await service.request('a', sign(ECDSA, 'm/44\'/61\'/0\'/0/0', 'digest-ecdsa', digest))).toMatchObject({ ok: true })
    expect(await service.request('a', sign(ECDSA, 'm/9\'/0', 'digest-ecdsa', new Uint8Array(31)))).toMatchObject({ ok: false, reason: 'failed' })
    expect(await service.request('a', sign(ECDSA, 'm/9\'/0', 'digest-schnorr', digest))).toMatchObject({ ok: false, reason: 'unsupported' })
  })

  it('over an Ethereum personal message recovers the address of the Hardhat account', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    const body = new TextEncoder().encode('hello')
    const signature = okResult(await service.request('a', sign(ECDSA, 'm/44\'/60\'/0\'/0/0', 'eth-personal-message', ethPayload('eth-personal-message', body))), 'sign').signature
    const key = secp256k1.Signature.fromCompact(signature.slice(0, 64)).addRecoveryBit(signature[64] ?? 0).recoverPublicKey(personalMessageDigest(body))
    expect(bytesToHex(addressOfPublicKey(key.toRawBytes(false)) ?? new Uint8Array())).toBe('f39fd6e51aad88f6f4ce6ab8827279cffFb92266'.toLowerCase())
  })

  it('over a Nostr event verifies against the NIP-06 public key', async () => {
    service.unlock('a', entropyOf(NIP06))
    const payload = encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'hello' }) ?? new Uint8Array()
    const path = 'm/44\'/1237\'/0\'/0/0'
    const signature = okResult(await service.request('a', sign(SCHNORR, path, 'nostr-event', payload)), 'sign').signature
    const key = okResult(await service.request('a', getKey(SCHNORR, path)), 'get-key').publicKey
    const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([0, bytesToHex(key), 1_700_000_000, 1, [], 'hello'])))
    expect(schnorr.verify(signature, new Uint8Array(id), key)).toBe(true)
  })

  it('is refused for a payload type with no handler, a name from the prototype, and a payload over the cap', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    for (const type of ['unknown', 'constructor', '__proto__', 'toString']) expect(await service.request('a', sign(ECDSA, 'm/0', type, new Uint8Array(32))), type).toEqual({ ok: false, reason: 'unsupported' })
    expect(await service.request('a', sign(ECDSA, 'm/0', 'eth-personal-message', new Uint8Array(262_145)))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(handedKeys).toEqual([])
  })

  it('names why a payload was refused in a word of the handler\'s own', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    const reply = await service.request('a', sign(SCHNORR, 'm/44\'/1237\'/0\'/0/0', 'nostr-event', new TextEncoder().encode('{"kind":1}')))
    expect(reply).toEqual({ ok: false, reason: 'failed', detail: 'not-an-event' })
  })
})

describe('a NIP-44 call', () => {
  it('encrypts for a peer and the peer reads it, with the text never in a reply of its own kind', async () => {
    service.unlock('alice', entropyOf(NIP06))
    service.unlock('bob', entropyOf(HARDHAT))
    const path = 'm/44\'/1237\'/0\'/0/0'
    const alice = okResult(await service.request('alice', getKey(SCHNORR, path)), 'get-key').publicKey
    const bob = okResult(await service.request('bob', getKey(SCHNORR, path)), 'get-key').publicKey
    const text = new TextEncoder().encode('a private message')
    const sent = okResult(await service.request('alice', { kind: 'nip44', direction: 'encrypt', path, peerPublicKey: bob, payload: Uint8Array.from(text) }), 'nip44')
    expect(sent.direction).toBe('encrypt')
    const payload = Uint8Array.from(sent.output)
    const read = okResult(await service.request('bob', { kind: 'nip44', direction: 'decrypt', path, peerPublicKey: alice, payload }), 'nip44')
    expect(new TextDecoder().decode(read.output)).toBe('a private message')
    expect(handedKeys.length).toBeGreaterThanOrEqual(4)
  })

  it('refuses a peer key that is not 32 bytes or not on the curve, and a payload that does not decrypt', async () => {
    service.unlock('a', entropyOf(NIP06))
    const path = 'm/44\'/1237\'/0\'/0/0'
    const call = async (peerPublicKey: Uint8Array, direction: 'encrypt' | 'decrypt' = 'encrypt', payload = new Uint8Array([104, 105])): Promise<SignerReply> =>
      await service.request('a', { kind: 'nip44', direction, path, peerPublicKey, payload })
    expect(await call(new Uint8Array(31))).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
    expect(await call(new Uint8Array(33).fill(2))).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
    expect(await call(new Uint8Array(32).fill(255))).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
    expect(await call(new Uint8Array(32))).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
    const peer = hexToBytes(rowFor(NIP06, path)['xOnlyPublicKey'] ?? '')
    expect(await call(peer, 'decrypt', new TextEncoder().encode('x'.repeat(200)))).toMatchObject({ ok: false, reason: 'failed' })
  })

  it('zeroes the text it was given and the text it returns once the reply is sent', async () => {
    service.unlock('a', entropyOf(NIP06))
    const path = 'm/44\'/1237\'/0\'/0/0'
    const peer = hexToBytes(rowFor(NIP06, path)['xOnlyPublicKey'] ?? '')
    const payload = new TextEncoder().encode('secret words')
    const reply = await service.request('a', { kind: 'nip44', direction: 'encrypt', path, peerPublicKey: peer, payload })
    expect(payload.every((byte) => byte === 0)).toBe(true)
    const output = okResult(reply, 'nip44').output
    expect(output.some((byte) => byte !== 0)).toBe(true)
    wipeReply(reply)
    expect(output.every((byte) => byte === 0)).toBe(true)
  })
})

describe('what it holds', () => {
  it('refuses every request for an account that was never unlocked or has been locked', async () => {
    expect(await service.request('a', getKey(ECDSA, 'm/0'))).toEqual({ ok: false, reason: 'locked' })
    service.unlock('a', entropyOf(HARDHAT))
    expect(await service.request('a', getKey(ECDSA, 'm/0\''))).toMatchObject({ ok: true })
    expect(await service.request('b', getKey(ECDSA, 'm/0\''))).toEqual({ ok: false, reason: 'locked' })
    service.lock()
    expect(await service.request('a', getKey(ECDSA, 'm/0\''))).toEqual({ ok: false, reason: 'locked' })
    expect(await service.request('a', sign(ECDSA, 'm/0', 'eth-personal-message', new Uint8Array(1)))).toEqual({ ok: false, reason: 'locked' })
  })

  it('zeroes every seed when it locks, and the seed it replaces when an account is unlocked again', () => {
    service.unlock('a', entropyOf(HARDHAT))
    service.unlock('b', entropyOf(ABANDON))
    expect(heldSeeds).toHaveLength(2)
    expect(heldSeeds.every((seed) => seed.some((byte) => byte !== 0))).toBe(true)
    service.unlock('a', entropyOf(NIP06))
    expect(heldSeeds[0]?.every((byte) => byte === 0)).toBe(true)
    service.lock()
    expect(heldSeeds.every((seed) => seed.every((byte) => byte === 0))).toBe(true)
  })

  it('zeroes the key it derived for a call, whatever the call did', async () => {
    service.unlock('a', entropyOf(HARDHAT))
    await service.request('a', getKey(ECDSA, 'm/44\'/60\'/0\'/0/0'))
    await service.request('a', sign(ECDSA, 'm/44\'/60\'/0\'/0/0', 'eth-personal-message', ethPayload('eth-personal-message', new Uint8Array(3))))
    await service.request('a', sign(ECDSA, 'm/44\'/60\'/0\'/0/0', 'digest-ecdsa', new Uint8Array(32)))
    await service.request('a', sign(SCHNORR, 'm/44\'/1237\'/0\'/0/0', 'nostr-event', new Uint8Array(3)))
    expect(handedKeys.length).toBeGreaterThanOrEqual(4)
    expect(handedKeys.every((key) => key.every((byte) => byte === 0))).toBe(true)
  })

  it('refuses entropy that gives no phrase, and keeps nothing for it', async () => {
    expect(service.unlock('a', '00'.repeat(15))).toEqual({ ok: false, reason: 'failed', detail: 'bad-entropy' })
    expect(await service.request('a', getKey(ECDSA, 'm/0'))).toEqual({ ok: false, reason: 'locked' })
  })

  it('holds at most 64 accounts', () => {
    for (let at = 0; at < 64; at += 1) expect(service.unlock(`a${String(at)}`, entropyOf(ABANDON))).toMatchObject({ ok: true })
    expect(service.unlock('one-more', entropyOf(ABANDON))).toEqual({ ok: false, reason: 'failed', detail: 'too-many' })
    expect(service.unlock('a3', entropyOf(HARDHAT))).toMatchObject({ ok: true })
  })
})
