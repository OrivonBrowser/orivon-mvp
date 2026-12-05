import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { addressOfPublicKey } from '../../../wallet/sign-payloads/eth-address.js'
import { ethPayload, personalMessageDigest } from '../../../wallet/sign-payloads/eth.js'
import { MAX_SIGN_PAYLOAD_BYTES } from '../account/limits.js'
import { ABANDON, HARDHAT, fakeSecrets, rig } from './harness.js'

const ECDSA = 'secp256k1-ecdsa'
const SCHNORR = 'secp256k1-schnorr'
const ETH_PATH = 'm/44\'/60\'/0\'/0/0'

async function made (options: Parameters<typeof rig>[0] = {}) {
  const harness = rig(options)
  const outcome = await harness.book.importPhrase(HARDHAT, 'Hardhat')
  if (!outcome.ok) throw new Error(outcome.reason)
  return { ...harness, id: outcome.id }
}

describe('the accounts the package Account lists', () => {
  it('are of the one type the built-in Account has, with what the person reads and whether they are ready', async () => {
    const { call, book, store } = await made()
    expect(await call('accountTypes')).toEqual(['mnemonic'])
    const created = await book.create('Second')
    expect(created.ok).toBe(true)
    const list = await call('accountList')
    expect(list.map((entry: { label: string }) => entry.label)).toEqual(['Hardhat', 'Second'])
    expect(list.map((entry: { backedUp: boolean }) => entry.backedUp)).toEqual([true, false])
    expect(list.every((entry: { type: string, state: string }) => entry.type === 'mnemonic' && entry.state === 'ready')).toBe(true)
    expect((await store.list()).map((account) => Object.keys(account).sort())).toEqual([['backedUp', 'cipher', 'createdAt', 'id', 'iv', 'label', 'sealedKey'], ['backedUp', 'cipher', 'createdAt', 'id', 'iv', 'label', 'sealedKey']])
  })

  it('keep no phrase in the clear in the store, and mark a phrase as backed up only when the person says so', async () => {
    const { store, book } = await made()
    const created = await book.create('Fresh')
    if (!created.ok) throw new Error(created.reason)
    const text = JSON.stringify(await store.list(), (_key, value: unknown) => value instanceof Uint8Array ? bytesToHex(value) : value)
    for (const word of ['junk', 'test test']) expect(text).not.toContain(word)
    expect((await store.get(created.id))?.backedUp).toBe(false)
    expect(await book.markBackedUp(created.id)).toBe(true)
    expect((await store.get(created.id))?.backedUp).toBe(true)
    expect(await book.markBackedUp('nobody')).toBe(false)
  })

  it('say locked while nothing can open a sealed phrase, and ready again once it can', async () => {
    const { secrets, store } = await made()
    const restarted = rig({ secrets, store })
    secrets.on = false
    expect((await restarted.call('accountList'))[0].state).toBe('locked')
    expect(await restarted.call('accountOperate', (await store.list())[0]?.id, { scheme: ECDSA, path: ETH_PATH, payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', new Uint8Array(1)), context: {} })).toEqual({ ok: false, reason: 'locked' })
    secrets.on = true
    expect((await restarted.call('accountList'))[0].state).toBe('ready')
  })
})

describe('what the package Account signs and answers', () => {
  it('gives the published key of the Hardhat account and signs an Ethereum message its address recovers from', async () => {
    const { call, id } = await made()
    const key = await call('accountGetKey', id, { scheme: ECDSA, path: ETH_PATH })
    expect(key.ok).toBe(true)
    expect(bytesToHex(addressOfPublicKey(key.publicKey) ?? new Uint8Array())).toBe('f39fd6e51aad88f6f4ce6ab8827279cffFb92266'.toLowerCase())
    const body = new TextEncoder().encode('hello')
    const signed = await call('accountOperate', id, { scheme: ECDSA, path: ETH_PATH, payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', body), context: {} })
    expect(signed.ok).toBe(true)
    const recovered = secp256k1.Signature.fromCompact(signed.signature.slice(0, 64)).addRecoveryBit(signed.signature[64]).recoverPublicKey(personalMessageDigest(body))
    expect(bytesToHex(addressOfPublicKey(recovered.toRawBytes(false)) ?? new Uint8Array())).toBe('f39fd6e51aad88f6f4ce6ab8827279cffFb92266'.toLowerCase())
  })

  it('opens the phrase through `secrets` once for the first call that needs it, and holds the seed after that', async () => {
    const { secrets, store, id } = await made()
    const restarted = rig({ secrets, store })
    const decrypts: number[] = []
    const real = secrets.decrypt
    secrets.decrypt = async (bytes) => { decrypts.push(bytes.length); return await real(bytes) }
    expect((await restarted.call('accountGetKey', id, { scheme: SCHNORR, path: 'm/44\'/1237\'/0\'/0/0' })).ok).toBe(true)
    expect((await restarted.call('accountGetKey', id, { scheme: ECDSA, path: ETH_PATH })).ok).toBe(true)
    expect(decrypts).toHaveLength(1)
  })

  it('refuses an account it does not keep, a scheme or payload type it has no key or handler for, and a path outside its keys', async () => {
    const { call, id } = await made()
    const good = { scheme: ECDSA, path: ETH_PATH, payloadType: 'eth-personal-message', payload: ethPayload('eth-personal-message', new Uint8Array(1)), context: {} }
    expect(await call('accountOperate', 'nobody', good)).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await call('accountOperate', 3, good)).toEqual({ ok: false, reason: 'unknown-account' })
    expect(await call('accountOperate', id, { ...good, scheme: 'ed25519' })).toEqual({ ok: false, reason: 'unsupported' })
    for (const payloadType of ['nope', 'constructor', 7]) expect(await call('accountOperate', id, { ...good, payloadType })).toEqual({ ok: false, reason: 'unsupported' })
    for (const path of ['x', 'm//1', '', 7]) expect(await call('accountOperate', id, { ...good, path })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await call('accountOperate', id, { ...good, payload: 'text' })).toEqual({ ok: false, reason: 'failed' })
    expect(await call('accountOperate', id, { ...good, payload: new Uint8Array(MAX_SIGN_PAYLOAD_BYTES + 1) })).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await call('accountOperate', id, { ...good, context: { chain: 'x'.repeat(65) } })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await call('accountOperate', id, { ...good, ownIndexes: 'all' })).toEqual({ ok: false, reason: 'failed' })
    expect(await call('accountGetKey', id, { scheme: ECDSA, path: 'x' })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await call('accountGetKey', id, undefined)).toEqual({ ok: false, reason: 'unsupported' })
  })

  it('does a NIP-44 cipher under the Schnorr descriptor and refuses one with a bad direction, key or size, and several signatures in one call', async () => {
    const { call, id } = await made()
    const path = 'm/44\'/1237\'/0\'/0/0'
    const peer = (await call('accountGetKey', id, { scheme: SCHNORR, path: 'm/44\'/1237\'/0\'/0/1' })).publicKey
    const sealed = await call('accountCipher', id, { scheme: 'nip44-v2', direction: 'encrypt', path, peerPublicKey: peer, payload: new TextEncoder().encode('hi') })
    expect(sealed.ok).toBe(true)
    const own = (await call('accountGetKey', id, { scheme: SCHNORR, path })).publicKey
    const opened = await call('accountCipher', id, { scheme: 'nip44-v2', direction: 'decrypt', path: 'm/44\'/1237\'/0\'/0/1', peerPublicKey: own, payload: sealed.ciphertext })
    expect(new TextDecoder().decode(opened.plaintext)).toBe('hi')
    const base = { scheme: 'nip44-v2', direction: 'encrypt', path, peerPublicKey: peer, payload: new Uint8Array(1) }
    expect(await call('accountCipher', id, { ...base, scheme: 'other' })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await call('accountCipher', id, { ...base, direction: 'sideways' })).toEqual({ ok: false, reason: 'unsupported' })
    expect(await call('accountCipher', id, { ...base, peerPublicKey: new Uint8Array(5) })).toEqual({ ok: false, reason: 'failed' })
    expect(await call('accountCipher', id, { ...base, payload: new Uint8Array(65_536) })).toEqual({ ok: false, reason: 'payload-too-large' })
    expect(await call('accountOperateMany', id, [])).toEqual({ ok: false, reason: 'unsupported' })
  })
})

describe('an account kept in memory', () => {
  it('is listed as ready and backed up, signs while the host runs, and is written to no storage', async () => {
    const { call, provider, store } = rig({ secrets: fakeSecrets(false) })
    const id = provider.keepInMemory(`  ${ABANDON.toUpperCase()}  `, 'Imported')
    expect(id).not.toBeNull()
    expect(await call('accountList')).toEqual([{ id, type: 'mnemonic', label: 'Imported', createdAt: expect.any(Number), backedUp: true, state: 'ready' }])
    expect((await call('accountGetKey', id, { scheme: ECDSA, path: 'm/84\'/0\'/0\'/0/0' })).ok).toBe(true)
    expect(await store.list()).toEqual([])
  })

  it('is refused for text that is no recovery phrase', () => {
    const { provider } = rig()
    expect(provider.keepInMemory('not a phrase', 'x')).toBeNull()
    expect(provider.keepInMemory(HARDHAT.replace('junk', 'test'), 'x')).toBeNull()
  })

  it('cannot be made as a sealed account while nothing can seal it', async () => {
    const { book } = rig({ secrets: fakeSecrets(false) })
    expect(await book.importPhrase(HARDHAT, 'x')).toEqual({ ok: false, reason: 'no-keyring' })
    expect(await book.create('x')).toEqual({ ok: false, reason: 'no-keyring' })
  })
})

describe('what the panel does through the book', () => {
  it('imports only a valid phrase, shows the phrase it kept for a back-up, and says when it cannot open it', async () => {
    const { book, secrets, store } = rig()
    expect(await book.importPhrase('one two three', 'x')).toEqual({ ok: false, reason: 'not-a-phrase' })
    const made = await book.importPhrase(ABANDON, '  \u0007A  very   long label that goes on and on and on and on and on and on and on and on  ')
    if (!made.ok) throw new Error(made.reason)
    const label = (await store.get(made.id))?.label ?? ''
    expect(label).toHaveLength(60)
    expect(label.startsWith('A very long label that goes on')).toBe(true)
    expect(await book.phraseOf(made.id)).toEqual({ ok: true, phrase: ABANDON })
    expect(await book.phraseOf('nobody')).toEqual({ ok: false, reason: 'unknown' })
    secrets.on = false
    expect(await book.phraseOf(made.id)).toEqual({ ok: false, reason: 'unavailable' })
  })
})
