// What a Crypto may answer in place of a signature: nothing. Each function that uses a key ends in a sheet, a press and the Crypto's `finish`, or gives its caller nothing.
import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { encodePlain } from '../../../wallet/plain-wire.js'
import type { PlainValue } from '../../../wallet/crypto.js'
import { CRYPTO_REQUIRES } from '../builtins.js'
import { createCryptoClient } from '../crypto-client.js'
import type { CryptoClient } from '../crypto-client.js'
import { codeOf, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const bytes = Uint8Array.of(1, 2, 3)
const PEER = '79be667ef9dcbbac55a06295ce870b07029bfcdb2dce28d959f2815b16f81798'
const EVENT = { createdAt: 1, kind: 1, tags: [], content: 'hello' }

/** Arguments each function that uses a key takes, and a result of the shape its module gives it. */
const CALLS: Readonly<Record<string, { readonly args: readonly unknown[], readonly result: PlainValue }>> = {
  'ETH_0_1.signMessage': { args: [bytes], result: new Uint8Array(65) },
  'ETH_0_1.signTypedData': { args: ['{}'], result: new Uint8Array(65) },
  'ETH_0_1.signTransaction': { args: [{ chainId: 1, to: '0x7777777777777777777777777777777777777777', gas: 21_000, maxFeePerGas: '0x3b9aca00', maxPriorityFeePerGas: '0x0' }], result: new Uint8Array(110) },
  'BTC_0_1.signTransaction': { args: [bytes], result: { psbt: bytes, txHex: null } },
  'BTC_0_1.signMessage': { args: ['hello'], result: 'a signature' },
  'BTC_0_1.signLeafSpend': { args: [bytes, 4], result: { psbt: bytes, txHex: null } },
  'NOSTR_0_1.signEvent': { args: [EVENT], result: { ...EVENT, id: 'a'.repeat(64), pubkey: PEER, sig: 'b'.repeat(128) } },
  'NOSTR_0_1.nip44Encrypt': { args: [PEER, 'hello'], result: 'a payload' },
  'NOSTR_0_1.nip44Decrypt': { args: [PEER, 'a payload'], result: 'hello' }
}

const functions = OFFICIAL_MODULES.filter((module) => Object.hasOwn(CRYPTO_REQUIRES, module.code)).flatMap((module) => Object.entries(module.functions)
  .filter(([, spec]) => module.groups[spec.group]?.section === 'account')
  .map(([fn, spec]) => ({ call: `${module.code}.${fn}`, code: module.code, fn, browserOnly: module.groups[spec.group]?.browserOnly === true })))

async function answering (reply: Readonly<Record<string, unknown>>): Promise<{ readonly fixture: WalletFixture, readonly struck: string[], readonly asked: string[] }> {
  const struck: string[] = []
  const asked: string[] = []
  const clientFor = (code: string): CryptoClient => createCryptoClient({
    code,
    by: { id: 'test', name: 'Fixture Crypto' },
    requires: CRYPTO_REQUIRES[code] as CryptoClient['requires'],
    call: async (fn) => { asked.push(fn); return await Promise.resolve(fn === 'addressFromKey' ? 'an-address' : fn === 'prepare' ? reply : undefined) },
    strike: (reason) => { struck.push(reason) }
  })
  const fixture = await walletFixture({ onePath: { clientFor, record: async () => await Promise.resolve('kept') } })
  fixture.auto.answer = 'confirm'
  return { fixture, struck, asked }
}

const called = async (fixture: WalletFixture, { code, fn, call, browserOnly }: (typeof functions)[number]): Promise<unknown> => {
  const args = CALLS[call]?.args ?? []
  const tab = fixture.newTab(1)
  return browserOnly
    ? await fixture.router.callInternal(PAYMENTS_PRINCIPAL, code, fn, args, { onBehalfOf: 'https://shop.example', sender: tab.id })
    : await fixture.call(code, fn, args, { tab })
}

describe('a function that uses a key', () => {
  it('is each one this file calls', () => {
    expect(functions.map((each) => each.call).sort()).toEqual(Object.keys(CALLS).sort())
  })

  it.each(functions)('gives its caller nothing when the Crypto answers $call itself, and counts that against the Crypto', async (each) => {
    const { fixture, struck, asked } = await answering({ ok: true, kind: 'answer', value: encodePlain(CALLS[each.call]?.result ?? null, 262_144) })
    expect(await codeOf(called(fixture, each))).toBe('unavailable')
    expect(struck).toHaveLength(1)
    expect(asked).toContain('prepare')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
    expect(fixture.cipher).not.toHaveBeenCalled()
  })

  it.each(functions)('gives its caller nothing when the Crypto answers $call with a record the browser keeps', async (each) => {
    const { fixture, struck } = await answering({ ok: true, kind: 'record', record: { do: 'status', id: 'an-id' } })
    expect(await codeOf(called(fixture, each))).toBe('unavailable')
    expect(struck).toHaveLength(1)
    expect(fixture.sheets).toEqual([])
  })
})

describe('the group a page was granted', () => {
  it('for signatures never reads a private message', async () => {
    const peer = hexToBytes(PEER)
    const struck: string[] = []
    const clientFor = (code: string): CryptoClient => createCryptoClient({
      code,
      by: { id: 'test', name: 'Fixture Crypto' },
      requires: CRYPTO_REQUIRES[code] as CryptoClient['requires'],
      call: async (fn, args) => {
        if (fn === 'addressFromKey') return 'an-address'
        const { path } = args[2] as { path: string }
        const request = { scheme: 'nip44-v2', path, payloadType: 'nip44-v2', payload: Uint8Array.of(2, ...peer, ...bytes), context: {} }
        return await Promise.resolve(fn === 'prepare' ? { ok: true, kind: 'cipher', request, cipher: { direction: 'decrypt', path, peer, payload: bytes } } : { ok: true, facts: { headline: 'Sign an event', rows: [], chips: [] } })
      },
      strike: (reason) => { struck.push(reason) }
    })
    const fixture = await walletFixture({ onePath: { clientFor } })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(fixture.call('NOSTR_0_1', 'signEvent', [EVENT], { tab: fixture.newTab(1) }))).toBe('unavailable')
    expect(struck).toHaveLength(1)
    expect(fixture.sheets).toEqual([])
    expect(fixture.cipher).not.toHaveBeenCalled()
  })

  it('for private messages never signs', async () => {
    const struck: string[] = []
    const clientFor = (code: string): CryptoClient => createCryptoClient({
      code,
      by: { id: 'test', name: 'Fixture Crypto' },
      requires: CRYPTO_REQUIRES[code] as CryptoClient['requires'],
      call: async (fn, args) => {
        if (fn === 'addressFromKey') return 'an-address'
        const { path, scheme } = args[2] as { path: string, scheme: string }
        return await Promise.resolve(fn === 'prepare' ? { ok: true, kind: 'sign', request: { scheme, path, payloadType: 'nostr-event', payload: bytes, context: {} } } : { ok: true, facts: { headline: 'Encrypt a message', rows: [], chips: [] } })
      },
      strike: (reason) => { struck.push(reason) }
    })
    const fixture = await walletFixture({ onePath: { clientFor } })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(fixture.call('NOSTR_0_1', 'nip44Encrypt', [PEER, 'hello'], { tab: fixture.newTab(1) }))).toBe('unavailable')
    expect(struck).toEqual(['answered a call with something its function never gives'])
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })
})
