import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import keyVectors from '../../../wallet/keys/key-vectors.json'
import { addressOfPublicKey } from '../../../wallet/sign-payloads/eth-address.js'
import { ethPayload, personalMessageDigest } from '../../../wallet/sign-payloads/eth.js'
import { encodeNostrEvent } from '../../../wallet/sign-payloads/nostr.js'
import { AccountSigner } from '../account/signer.js'
import { MAX_UNLOCKED_ACCOUNTS } from '../account/limits.js'
import { ABANDON, HARDHAT, NIP06 } from './harness.js'

const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'
const rows = keyVectors.derivations as Array<Record<string, string>>
const rowFor = (phrase: string, path: string): Record<string, string> => {
  const row = rows.find((each) => each['phrase'] === phrase && each['path'] === path)
  if (row === undefined) throw new Error(`no vector for ${path}`)
  return row
}
const request = (scheme: string, path: string, payloadType: string, payload: Uint8Array) => ({ scheme, path, payloadType, payload, context: {} })
const publicKey = (signer: AccountSigner, id: string, scheme: string, path: string): Uint8Array => {
  const outcome = signer.key(id, scheme, path)
  if (!outcome.ok) throw new Error(`no key: ${outcome.reason}`)
  return outcome.publicKey
}

describe('the keys the package signer derives', () => {
  it('are the published keys of BIP-84, BIP-86, NIP-06 and the Hardhat account', () => {
    const signer = new AccountSigner()
    expect(signer.unlock('abandon', ABANDON)).toBe('unlocked')
    signer.unlock('nip06', NIP06)
    signer.unlock('hardhat', HARDHAT)
    const bip84 = rowFor(ABANDON, 'm/84\'/0\'/0\'/0/0')
    expect(bytesToHex(publicKey(signer, 'abandon', ECDSA, bip84['path'] ?? ''))).toBe(bip84['publicKey'])
    const bip86 = rowFor(ABANDON, 'm/86\'/0\'/0\'/0/0')
    expect(bytesToHex(publicKey(signer, 'abandon', SCHNORR, bip86['path'] ?? ''))).toBe(bip86['xOnlyPublicKey'])
    const nostr = rowFor(NIP06, 'm/44\'/1237\'/0\'/0/0')
    expect(bytesToHex(publicKey(signer, 'nip06', SCHNORR, nostr['path'] ?? ''))).toBe(nostr['xOnlyPublicKey'])
    const hardhat = rowFor(HARDHAT, 'm/44\'/60\'/0\'/0/0')
    const key = publicKey(signer, 'hardhat', ECDSA, hardhat['path'] ?? '')
    expect(key).toEqual(secp256k1.getPublicKey(hexToBytes(hardhat['privateKey'] ?? ''), true))
    expect(bytesToHex(addressOfPublicKey(key) ?? new Uint8Array())).toBe((hardhat['address'] ?? '').slice(2).toLowerCase())
  })

  it('are refused for a scheme it has no key for, a path that is not one, and an account it holds no seed of', () => {
    const signer = new AccountSigner()
    signer.unlock('a', HARDHAT)
    expect(signer.key('a', 'ed25519', 'm/0')).toEqual({ ok: false, reason: 'unsupported' })
    for (const path of ['m/044\'', 'm/2147483648', 'x', 'm/0\'/', 'm//1']) expect(signer.key('a', ECDSA, path), path).toEqual({ ok: false, reason: 'path-not-served' })
    expect(signer.key('other', ECDSA, 'm/0')).toEqual({ ok: false, reason: 'locked' })
  })
})

describe('a signature of the package signer', () => {
  it('over an Ethereum personal message recovers the address of the Hardhat account', async () => {
    const signer = new AccountSigner()
    signer.unlock('a', HARDHAT)
    const body = new TextEncoder().encode('hello')
    const outcome = await signer.sign('a', request(ECDSA, 'm/44\'/60\'/0\'/0/0', 'eth-personal-message', ethPayload('eth-personal-message', body)))
    if (!outcome.ok) throw new Error(outcome.reason)
    const key = secp256k1.Signature.fromCompact(outcome.signature.slice(0, 64)).addRecoveryBit(outcome.signature[64] ?? 0).recoverPublicKey(personalMessageDigest(body))
    expect(bytesToHex(addressOfPublicKey(key.toRawBytes(false)) ?? new Uint8Array())).toBe('f39fd6e51aad88f6f4ce6ab8827279cffFb92266'.toLowerCase())
  })

  it('over a Nostr event verifies against the NIP-06 public key', async () => {
    const signer = new AccountSigner()
    signer.unlock('a', NIP06)
    const payload = encodeNostrEvent({ created_at: 1_700_000_000, kind: 1, tags: [], content: 'hello' }) ?? new Uint8Array()
    const path = 'm/44\'/1237\'/0\'/0/0'
    const outcome = await signer.sign('a', request(SCHNORR, path, 'nostr-event', payload))
    if (!outcome.ok) throw new Error(outcome.reason)
    const key = publicKey(signer, 'a', SCHNORR, path)
    const id = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([0, bytesToHex(key), 1_700_000_000, 1, [], 'hello'])))
    expect(schnorr.verify(outcome.signature, new Uint8Array(id), key)).toBe(true)
  })

  it('is refused for a payload type with no handler, a name from the prototype, a payload over the cap and an account that is locked', async () => {
    const signer = new AccountSigner()
    signer.unlock('a', HARDHAT)
    for (const type of ['unknown', 'constructor', '__proto__', 'toString']) expect(await signer.sign('a', request(ECDSA, 'm/0', type, new Uint8Array(32))), type).toEqual({ ok: false, reason: 'unsupported' })
    expect(await signer.sign('a', request(ECDSA, 'm/0', 'eth-personal-message', new Uint8Array(262_145)))).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await signer.sign('b', request(ECDSA, 'm/0', 'eth-personal-message', new Uint8Array(1)))).toEqual({ ok: false, reason: 'locked' })
  })
})

describe('the seeds the signer holds', () => {
  it('are dropped by lock, so every call is then refused as locked', () => {
    const signer = new AccountSigner()
    signer.unlock('a', HARDHAT)
    expect(signer.holds('a')).toBe(true)
    signer.lock()
    expect(signer.holds('a')).toBe(false)
    expect(signer.key('a', ECDSA, 'm/44\'/60\'/0\'/0/0')).toEqual({ ok: false, reason: 'locked' })
  })

  it('are refused for text that is no phrase, and past the most it holds at once', () => {
    const signer = new AccountSigner()
    expect(signer.unlock('a', 'not a phrase')).toBe('bad-phrase')
    expect(signer.unlock('a', HARDHAT.replace('junk', 'test'))).toBe('bad-phrase')
    for (let at = 0; at < MAX_UNLOCKED_ACCOUNTS; at += 1) expect(signer.unlock(`id-${String(at)}`, HARDHAT)).toBe('unlocked')
    expect(signer.unlock('one-more', HARDHAT)).toBe('too-many')
    expect(signer.unlock('id-0', ABANDON)).toBe('unlocked')
  })

  it('make a cipher both parties open: NIP-44 between two accounts', () => {
    const signer = new AccountSigner()
    signer.unlock('alice', NIP06)
    signer.unlock('bob', HARDHAT)
    const path = 'm/44\'/1237\'/0\'/0/0'
    const alice = publicKey(signer, 'alice', SCHNORR, path)
    const bob = publicKey(signer, 'bob', SCHNORR, path)
    const sealed = signer.cipher('alice', path, { direction: 'encrypt', peerPublicKey: bob, payload: new TextEncoder().encode('hi bob') })
    if (!sealed.ok) throw new Error(sealed.reason)
    const opened = signer.cipher('bob', path, { direction: 'decrypt', peerPublicKey: alice, payload: sealed.output })
    expect(opened.ok && new TextDecoder().decode(opened.output)).toBe('hi bob')
    expect(signer.cipher('alice', path, { direction: 'encrypt', peerPublicKey: new Uint8Array(5), payload: new Uint8Array(1) })).toEqual({ ok: false, reason: 'failed', detail: 'bad-public-key' })
    expect(signer.cipher('alice', 'x', { direction: 'encrypt', peerPublicKey: bob, payload: new Uint8Array(1) })).toEqual({ ok: false, reason: 'path-not-served' })
  })
})
