import { describe, expect, it } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1'
import { hexToBytes } from '@noble/hashes/utils.js'
import { runConformance } from '../../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import type { CoreCrypto } from '../../../../wallet/crypto.js'
import { computeEventId } from '../nip01.js'
import { CONFORMANCE_ACCOUNT_ID, createConformanceAccount, NOSTR_CONFORMANCE, nostrConformanceInvoke } from '../conformance.js'
import { createNostrCrypto } from '../../../wallet/nostr/crypto.js'
import table from '../../../../standards/coins/nostr-0-1.vectors.json'

const module = OFFICIAL_MODULES.find((entry) => entry.code === 'NOSTR_0_1')
if (module === undefined) throw new Error('NOSTR_0_1 is not an official module')
const [first, second] = table.nip06

describe('the key of the conformance run', () => {
  it('is the first NIP-06 row, and the peer is the second', () => {
    expect(NOSTR_CONFORMANCE.phrase).toBe(first?.phrase)
    expect(NOSTR_CONFORMANCE.path).toBe(first?.path)
    expect(NOSTR_CONFORMANCE.peerPublicKey).toBe(second?.xOnlyPublicKey)
  })

  it('serves its own path and nothing else', async () => {
    const account = createConformanceAccount()
    expect(await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: 'secp256k1-schnorr', path: NOSTR_CONFORMANCE.path })).toEqual({ ok: true, publicKey: hexToBytes(first?.xOnlyPublicKey ?? '') })
    expect(await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: 'secp256k1-schnorr', path: 'm/44\'/1237\'/1\'/0/0' })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.accountGetKey('main', { scheme: 'secp256k1-schnorr', path: NOSTR_CONFORMANCE.path })).toEqual({ ok: false, reason: 'path-not-served' })
    expect(await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: 'secp256k1-ecdsa', path: NOSTR_CONFORMANCE.path })).toEqual({ ok: false, reason: 'path-not-served' })
    const request = { scheme: 'secp256k1-schnorr', path: NOSTR_CONFORMANCE.path, payloadType: 'digest-schnorr', payload: new Uint8Array(32), context: {} }
    expect(await account.accountOperate(CONFORMANCE_ACCOUNT_ID, request)).toEqual({ ok: false, reason: 'unsupported' })
  })
})

describe('the vectors of NOSTR_0_1 on the built-in Crypto', () => {
  it('all pass, and three of them expect an answer', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(createNostrCrypto()))
    expect(report.failed).toEqual([])
    expect(report).toMatchObject({ passed: module.behaviour.vectors.length, ran: module.behaviour.vectors.length, skipped: 0, answered: 3 })
  })

  it('answer getPublicKey with the keys of the first NIP-06 row', async () => {
    const invoke = nostrConformanceInvoke(createNostrCrypto())
    expect(await invoke('getPublicKey', [])).toEqual({ hex: first?.xOnlyPublicKey, npub: first?.npub })
  })

  it('answer signEvent with an event whose id and signature check', async () => {
    const invoke = nostrConformanceInvoke(createNostrCrypto())
    const signed = await invoke('signEvent', [{ createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello nostr' }]) as Record<string, unknown> & { tags: string[][] }
    const fields = { created_at: signed.createdAt as number, kind: signed.kind as number, tags: signed.tags, content: signed.content as string, pubkey: signed.pubkey as string }
    expect(signed.pubkey).toBe(first?.xOnlyPublicKey)
    expect(signed.id).toBe(await computeEventId(fields))
    expect(schnorr.verify(hexToBytes(signed.sig as string), hexToBytes(signed.id as string), hexToBytes(signed.pubkey as string))).toBe(true)
  })

  it('answer a message to the key itself with the text it was given', async () => {
    const invoke = nostrConformanceInvoke(createNostrCrypto())
    const self = first?.xOnlyPublicKey ?? ''
    const payload = await invoke('nip44Encrypt', [self, 'héllo 😀']) as string
    expect(payload).toMatch(/^A[A-Za-z0-9+/]+=*$/)
    expect(await invoke('nip44Decrypt', [self, payload])).toBe('héllo 😀')
    await expect(invoke('nip44Decrypt', [NOSTR_CONFORMANCE.peerPublicKey, payload])).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuse a function the module does not have', async () => {
    await expect(nostrConformanceInvoke(createNostrCrypto())('nip04Encrypt', [])).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('a Crypto that does not do what the standard says', () => {
  const real = createNostrCrypto()
  const broken = (change: Partial<CoreCrypto>): CoreCrypto => ({ ...real, ...change })

  it('fails when it answers an address that is not an npub', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(broken({ addressFromKey: () => Promise.resolve('0xabc') })))
    expect(report.failed.map((failure) => failure.fn)).toContain('getPublicKey')
  })

  it('fails when it signs and leaves out what the standard returns', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(broken({ finish: () => Promise.resolve({ ok: true, result: { id: 'x' } }) })))
    expect(report.failed.map((failure) => failure.fn)).toEqual(['signEvent'])
  })

  it('fails when it signs an event the standard refuses', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(broken({
      prepare: (operation, from) => real.prepare({ ...operation, args: [{ createdAt: 1, kind: 1, tags: [], content: 'ok' }] }, from)
    })))
    expect(report.failed.map((failure) => failure.fn)).toContain('signEvent')
  })

  it('fails when it is unavailable', async () => {
    const report = await runConformance(module, nostrConformanceInvoke(broken({ prepare: () => Promise.resolve({ ok: false, reason: 'unavailable' }) })))
    expect(report.failed.length).toBeGreaterThanOrEqual(1)
  })
})
