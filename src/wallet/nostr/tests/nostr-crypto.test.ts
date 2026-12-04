import { describe, expect, it } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1'
import { hexToBytes } from '@noble/hashes/utils.js'
import { descriptorServes } from '../../compatibility.js'
import { listFits } from '../../compatibility.js'
import type { CryptoOperation, SigningSource } from '../../crypto.js'
import { nostrEventDigest } from '../../sign-payloads/nostr.js'
import { MNEMONIC, kindOf, LEDGER, descriptor, ECDSA } from '../../tests/fixtures.js'
import { signSchnorr } from '../../keys/secp256k1.js'
import { createNostrCrypto, finishNostrCipher, NIP06_LABEL, NIP06_TEMPLATE, nip06List, NOSTR_CODE, NOSTR_REQUIRES, NOSTR_SCHEME, nostrAnswerHolds, nostrKeyAnswer, prepareNostrCipher } from '../nostr-crypto.js'
import table from '../../../standards/coins/nostr-0-1.vectors.json'
import { hexOf } from '../npub.js'

const crypto = createNostrCrypto()
const [first, second] = table.nip06
const KEY = hexToBytes(first?.privateKey ?? '')
const PUBKEY = hexToBytes(first?.xOnlyPublicKey ?? '')
const from = (extra: Partial<SigningSource> = {}): SigningSource => ({ accountId: 'main', path: 'm/44\'/1237\'/0\'/0/0', scheme: NOSTR_SCHEME, address: first?.npub ?? '', ...extra })
const sign = (createdAt = 1_700_000_000, extra: Record<string, unknown> = {}): CryptoOperation => ({
  name: 'signEvent',
  args: [{ createdAt, kind: 1, tags: [['t', 'orivon']], content: 'hello', ...extra }] as CryptoOperation['args']
})

describe('the Crypto of NOSTR_0_1', () => {
  it('is the code, asks for schnorr keys under the NIP-06 subtree and lists sign and nip44-v2', () => {
    expect(crypto.code).toBe('NOSTR_0_1')
    expect(NOSTR_CODE).toBe('NOSTR_0_1')
    expect(NOSTR_REQUIRES).toEqual({ scheme: 'secp256k1-schnorr', capabilities: ['sign', 'nip44-v2'], keyList: ['m/44\'/1237\'/{*}'] })
    expect(crypto.requires).toBe(NOSTR_REQUIRES)
  })

  it('is served by an Account that holds schnorr keys and lists nip44-v2, and by no other', () => {
    const [ecdsa, schnorrDescriptor] = MNEMONIC
    expect(descriptorServes(schnorrDescriptor ?? descriptor(ECDSA, []), NOSTR_REQUIRES, kindOf)).toBeNull()
    expect(descriptorServes(ecdsa ?? descriptor(ECDSA, []), NOSTR_REQUIRES, kindOf)).not.toBeNull()
    expect(descriptorServes(LEDGER[0] ?? descriptor(ECDSA, []), NOSTR_REQUIRES, kindOf)).not.toBeNull()
    expect(descriptorServes(descriptor('secp256k1-schnorr', ['m/{*}']), NOSTR_REQUIRES, kindOf)).not.toBeNull()
  })
})

describe('the list of NIP-06', () => {
  it('is a derivation list at m/44\'/1237\'/{i}\'/0/0 that fits the Crypto and an Account that derives it', () => {
    const list = nip06List('builtin:nostr-nip06')
    expect(list).toEqual({ id: 'builtin:nostr-nip06', code: 'NOSTR_0_1', label: 'Nostr (NIP-06)', kind: 'derivation', pathTemplate: 'm/44\'/1237\'/{i}\'/0/0' })
    expect([NIP06_LABEL, NIP06_TEMPLATE]).toEqual(['Nostr (NIP-06)', 'm/44\'/1237\'/{i}\'/0/0'])
    expect(listFits(list, NOSTR_REQUIRES, MNEMONIC[1]).ok).toBe(true)
    expect(listFits({ ...list, pathTemplate: 'm/44\'/60\'/{i}\'/0/0' }, NOSTR_REQUIRES).ok).toBe(false)
  })
})

describe('the address of a key', () => {
  it('is the npub of the x-only key, or of the compressed key an Account may give', async () => {
    for (const row of table.nip06) {
      const x = hexToBytes(row.xOnlyPublicKey)
      expect(await crypto.addressFromKey(x, { path: row.path }), row.source).toBe(row.npub)
      expect(await crypto.addressFromKey(Uint8Array.of(2, ...x), { path: row.path }), row.source).toBe(row.npub)
      expect(nostrKeyAnswer(x)).toEqual({ hex: row.xOnlyPublicKey, npub: row.npub })
    }
  })

  it('is null for a key that is not on the curve, or not 32 or 33 bytes', async () => {
    for (const bad of [new Uint8Array(32).fill(255), new Uint8Array(32), new Uint8Array(31), new Uint8Array(65).fill(4), Uint8Array.of(5, ...new Uint8Array(32))]) {
      expect(await crypto.addressFromKey(bad, { path: 'm' }), String(bad.length)).toBeNull()
    }
    expect(nostrKeyAnswer(new Uint8Array(32).fill(255))).toBeNull()
  })
})

describe('signing an event', () => {
  it('writes a request for the Account: the event as the payload, the path and scheme of the site, no chain', async () => {
    const prepared = await crypto.prepare(sign(), from())
    if (!prepared.ok) throw new Error('refused')
    expect(Object.keys(prepared).sort()).toEqual(['carry', 'ok', 'request'])
    expect(prepared.request).toMatchObject({ scheme: 'secp256k1-schnorr', path: 'm/44\'/1237\'/0\'/0/0', payloadType: 'nostr-event', context: {} })
    expect(new TextDecoder().decode(prepared.request.payload)).toBe('{"created_at":1700000000,"kind":1,"tags":[["t","orivon"]],"content":"hello"}')
    expect(structuredClone(prepared.carry)).toEqual(prepared.carry)
  })

  it('gives the signed events the vectors publish, once the Account has signed what the request holds', async () => {
    for (const row of table.events.filter((entry) => entry.secretKey === first?.privateKey)) {
      const operation: CryptoOperation = { name: 'signEvent', args: [{ createdAt: row.created_at, kind: row.kind, tags: row.tags, content: row.content }] as CryptoOperation['args'] }
      const prepared = await crypto.prepare(operation, from())
      if (!prepared.ok) throw new Error(`refused ${row.id}`)
      const digest = await nostrEventDigest(prepared.request.payload, PUBKEY)
      expect(hexOf(digest ?? new Uint8Array()), row.id).toBe(row.id)
      const signature = signSchnorr(digest ?? new Uint8Array(), KEY, hexToBytes(row.auxRand))
      const finished = await crypto.finish(operation, prepared.carry, signature)
      expect(finished, row.id).toEqual({ ok: true, result: { id: row.id, pubkey: row.pubkey, createdAt: row.created_at, kind: row.kind, tags: row.tags, content: row.content, sig: row.sig } })
    }
  })

  it('refuses what is not exactly signEvent of one event of the four fields', async () => {
    const refusals: Array<[CryptoOperation, string]> = [
      [{ name: 'getPublicKey', args: [] }, 'unsupported-operation'],
      [{ name: 'nip44Encrypt', args: [] }, 'unsupported-operation'],
      [{ name: 'signEvent', args: [] }, 'bad-arguments'],
      [{ name: 'signEvent', args: [sign().args[0] ?? null, sign().args[0] ?? null] }, 'bad-arguments'],
      [sign(1_700_000_000, { pubkey: hexOf(PUBKEY) }), 'bad-arguments'],
      [sign(1_700_000_000, { id: 'a' }), 'bad-arguments'],
      [sign(-1), 'bad-arguments'],
      [sign(1_700_000_000, { kind: 70_000 }), 'bad-arguments'],
      [sign(1_700_000_000, { content: 'bell \u0007' }), 'bad-arguments'],
      [{ name: 'signEvent', args: [{ created_at: 1, kind: 1, tags: [], content: '' }] as CryptoOperation['args'] }, 'bad-arguments'],
      [{ name: 'signEvent', args: [{ createdAt: 1, created_at: 5, kind: 1, tags: [], content: '' }] as CryptoOperation['args'] }, 'bad-arguments'],
      [{ name: 'signEvent', args: ['{}'] }, 'bad-arguments']
    ]
    for (const [operation, reason] of refusals) expect(await crypto.prepare(operation, from()), JSON.stringify(operation)).toEqual({ ok: false, reason })
  })

  it('refuses a source that is not a Nostr key: another scheme, an address that is not an npub', async () => {
    expect(await crypto.prepare(sign(), from({ scheme: 'secp256k1-ecdsa' }))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(sign(), from({ address: first?.xOnlyPublicKey ?? '' }))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(await crypto.prepare(sign(), from({ address: '0x0000000000000000000000000000000000000001' }))).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('refuses an event whose payload passes what the decoder reads', async () => {
    const big = sign(1, { content: '€'.repeat(100_000), tags: Array.from({ length: 20 }, () => ['t', '€'.repeat(4000)]) })
    expect(await crypto.prepare(big, from())).toEqual({ ok: false, reason: 'bad-arguments' })
  })

  it('refuses a signature that is not the Account\'s for this event and key', async () => {
    const operation = sign()
    const prepared = await crypto.prepare(operation, from())
    if (!prepared.ok) throw new Error('refused')
    const other = await nostrEventDigest(new TextEncoder().encode('{"created_at":1,"kind":1,"tags":[],"content":"other"}'), PUBKEY)
    const wrong = signSchnorr(other ?? new Uint8Array(), KEY)
    const secondKey = hexToBytes(second?.privateKey ?? '')
    const digest = await nostrEventDigest(prepared.request.payload, PUBKEY)
    const signedByOther = signSchnorr(digest ?? new Uint8Array(), secondKey)
    const good = signSchnorr(digest ?? new Uint8Array(), KEY)
    expect(schnorr.verify(good, digest ?? new Uint8Array(), PUBKEY)).toBe(true)
    for (const signature of [wrong, signedByOther, good.slice(1), new Uint8Array(64), good.subarray(0, 63)]) {
      expect(await crypto.finish(operation, prepared.carry, signature)).toEqual({ ok: false, reason: 'failed' })
    }
    expect((await crypto.finish(operation, prepared.carry, good)).ok).toBe(true)
  })

  it('judges an answer by one check, which is the wallet\'s too: the Schnorr signature of the event\'s id under the key, and nothing else', async () => {
    const operation = sign()
    const prepared = await crypto.prepare(operation, from())
    if (!prepared.ok) throw new Error('refused')
    const digest = await nostrEventDigest(prepared.request.payload, PUBKEY)
    const good = signSchnorr(digest ?? new Uint8Array(), KEY)
    const secondKey = hexToBytes(second?.privateKey ?? '')
    const signedByOther = signSchnorr(digest ?? new Uint8Array(), secondKey)
    expect(await nostrAnswerHolds(prepared.request.payload, PUBKEY, good)).toBe(true)
    for (const bad of [signedByOther, good.slice(1), new Uint8Array(64), good.subarray(0, 63), new Uint8Array([...good, 0]), new Uint8Array(256 * 1024), new Uint8Array()]) {
      expect(await nostrAnswerHolds(prepared.request.payload, PUBKEY, bad)).toBe(false)
    }
    expect(await nostrAnswerHolds(prepared.request.payload, hexToBytes(second?.xOnlyPublicKey ?? ''), good)).toBe(false)
    expect(await nostrAnswerHolds(new TextEncoder().encode('{}'), PUBKEY, good)).toBe(false)
    expect(await nostrAnswerHolds(prepared.request.payload, PUBKEY.slice(1), good)).toBe(false)
  })

  it('finishes only from the carry it wrote', async () => {
    const operation = sign()
    const good = signSchnorr(new Uint8Array(32).fill(1), KEY)
    for (const carry of [undefined, null, 'x', [], { pubkey: hexOf(PUBKEY) }, { event: { created_at: 1, kind: 1, tags: [], content: '' } }, { pubkey: 'AB'.repeat(32), event: { created_at: 1, kind: 1, tags: [], content: '' } }, { pubkey: hexOf(PUBKEY), event: { kind: 1 } }]) {
      expect(await crypto.finish(operation, carry, good), JSON.stringify(carry)).toEqual({ ok: false, reason: 'failed' })
    }
    expect(await crypto.finish({ name: 'nip44Encrypt', args: [] }, undefined, good)).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})

describe('a private message', () => {
  const peer = second?.xOnlyPublicKey ?? ''
  const op = (name: string, ...args: unknown[]): CryptoOperation => ({ name, args: args as CryptoOperation['args'] })

  it('is encrypted by a request the Account answers: the text as UTF-8, the other key as 32 bytes, the site\'s path', () => {
    const prepared = prepareNostrCipher(op('nip44Encrypt', peer, 'héllo'), from())
    expect(prepared).toEqual({ ok: true, request: { scheme: 'nip44-v2', direction: 'encrypt', path: 'm/44\'/1237\'/0\'/0/0', peerPublicKey: hexToBytes(peer), payload: new TextEncoder().encode('héllo') } })
  })

  it('is read by a request that holds the payload text as ASCII', () => {
    const payload = `A${'B'.repeat(131)}`
    const prepared = prepareNostrCipher(op('nip44Decrypt', peer.toUpperCase(), payload), from())
    expect(prepared).toMatchObject({ ok: true, request: { direction: 'decrypt', peerPublicKey: hexToBytes(peer), payload: new TextEncoder().encode(payload) } })
  })

  it('refuses what is not the call: another name, a key that is not 32 bytes of hexadecimal, no text, text past 65535 bytes, a lone surrogate, text that is not base64 or is the wrong size', () => {
    const refusals: Array<[CryptoOperation, string]> = [
      [op('signEvent', peer, 'x'), 'unsupported-operation'],
      [op('nip44Encrypt', peer), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'x', 'y'), 'bad-arguments'],
      [op('nip44Encrypt', peer.slice(2), 'x'), 'bad-arguments'],
      [op('nip44Encrypt', `${peer.slice(2)}zz`, 'x'), 'bad-arguments'],
      [op('nip44Encrypt', 5, 'x'), 'bad-arguments'],
      [op('nip44Encrypt', peer, ''), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'a'.repeat(65_536)), 'bad-arguments'],
      [op('nip44Encrypt', peer, '€'.repeat(21_846)), 'bad-arguments'],
      [op('nip44Encrypt', peer, 'a\ud800'), 'bad-arguments'],
      [op('nip44Encrypt', peer, 7), 'bad-arguments'],
      [op('nip44Decrypt', peer, 'short'), 'bad-arguments'],
      [op('nip44Decrypt', peer, `#${'A'.repeat(200)}`), 'bad-arguments'],
      [op('nip44Decrypt', peer, 'A'.repeat(87_473)), 'bad-arguments'],
      [op('nip44Decrypt', peer, `${'A'.repeat(200)}€`), 'bad-arguments']
    ]
    for (const [operation, reason] of refusals) expect(prepareNostrCipher(operation, from()), JSON.stringify(operation).slice(0, 80)).toEqual({ ok: false, reason })
    expect(prepareNostrCipher(op('nip44Encrypt', peer, 'x'), from({ scheme: 'secp256k1-ecdsa' }))).toEqual({ ok: false, reason: 'bad-arguments' })
    expect(prepareNostrCipher(op('nip44Encrypt', peer, 'a'.repeat(65_535)), from()).ok).toBe(true)
  })

  it('is answered with the payload text, or the plaintext, and nothing else', () => {
    const encrypt = op('nip44Encrypt', peer, 'x')
    const decrypt = op('nip44Decrypt', peer, 'A'.repeat(200))
    const payload = new TextEncoder().encode(`Ag${'A'.repeat(140)}==`)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: payload })).toEqual({ ok: true, result: `Ag${'A'.repeat(140)}==` })
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new TextEncoder().encode('héllo') })).toEqual({ ok: true, result: 'héllo' })
    const failed = { ok: false, reason: 'failed' } as const
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: new TextEncoder().encode('not base64 at all') })).toEqual(failed)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'encrypt', ciphertext: new TextEncoder().encode('A'.repeat(87_473)) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new TextEncoder().encode('\ufeffkept') })).toEqual({ ok: true, result: '\ufeffkept' })
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: Uint8Array.of(0xc3, 0x28) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array(65_536).fill(97) })).toEqual(failed)
    expect(finishNostrCipher(decrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array() })).toEqual(failed)
    expect(finishNostrCipher(encrypt, { ok: true, direction: 'decrypt', plaintext: new Uint8Array(1) })).toEqual(failed)
    expect(finishNostrCipher(op('signEvent'), { ok: true, direction: 'decrypt', plaintext: new Uint8Array(1) })).toEqual({ ok: false, reason: 'unsupported-operation' })
  })
})
