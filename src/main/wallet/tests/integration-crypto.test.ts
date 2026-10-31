import { describe, expect, it } from 'vitest'
import type { CryptoOperation, CryptoProvider, SigningSource } from '../../../wallet/crypto.js'
import { createConformanceAccount, CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE } from '../../../wallet/nostr/conformance.js'
import { createNostrCrypto, NOSTR_REQUIRES, NOSTR_SCHEME } from '../../../wallet/nostr/nostr-crypto.js'
import { decodePlain, encodePlain } from '../../../wallet/plain-wire.js'
import { createIntegrationCrypto } from '../integration-crypto.js'
import type { CryptoCall } from '../integration-crypto.js'

const builtin = createNostrCrypto()
const account = createConformanceAccount()
const EVENT = { kind: 1, createdAt: 1_700_000_000, tags: [] as string[][], content: 'hello' }
const SIGN: CryptoOperation = { name: 'signEvent', args: [EVENT] }

async function sourceOf (): Promise<SigningSource> {
  const key = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path })
  if (!key.ok) throw new Error('no key')
  const address = await builtin.addressFromKey(key.publicKey, { path: NOSTR_CONFORMANCE.path })
  return { accountId: CONFORMANCE_ACCOUNT_ID, path: NOSTR_CONFORMANCE.path, scheme: NOSTR_SCHEME, address: address ?? '' }
}

/** What an installed Crypto's page answers, here the built-in Nostr Crypto speaking the wire; `tweak` changes one answer into what a hostile one would give. */
function host (tweak: (fn: string, answer: Record<string, unknown> | string | null) => unknown = (_fn, answer) => answer): { call: CryptoCall, calls: Array<{ fn: string, args: readonly unknown[] }> } {
  const calls: Array<{ fn: string, args: readonly unknown[] }> = []
  const call: CryptoCall = async (fn, args) => {
    calls.push({ fn, args })
    if (fn === 'addressFromKey') return tweak(fn, await builtin.addressFromKey(args[1] as Uint8Array, { path: args[2] as string }))
    const operation = decodePlain(args[1], 1 << 18) as unknown as CryptoOperation
    if (fn === 'prepare') {
      const from = args[2] as { path: string, scheme: string, address: string }
      const prepared = await builtin.prepare(operation, { accountId: CONFORMANCE_ACCOUNT_ID, ...from })
      if (!prepared.ok) return tweak(fn, { ok: false, reason: prepared.reason })
      return tweak(fn, { ok: true, request: { ...prepared.request }, carry: encodePlain(prepared.carry, 1 << 18) as string })
    }
    const carry = args[2] === null ? undefined : decodePlain(args[2], 1 << 18)
    const finished = await builtin.finish(operation, carry, args[3] as Uint8Array)
    return tweak(fn, finished.ok ? { ok: true, result: encodePlain(finished.result, 1 << 18) as string } : { ok: false, reason: finished.reason })
  }
  return { call, calls }
}

function proxy (call: CryptoCall, strikes: string[] = []): CryptoProvider {
  return createIntegrationCrypto({ code: 'NOSTR_0_1', requires: NOSTR_REQUIRES, builtin, call, strike: (reason) => { strikes.push(reason) } })
}

describe('an installed Crypto', () => {
  it('prepares a request, is signed by the Account and finishes the answer a site gets', async () => {
    const crypto = proxy(host().call)
    const from = await sourceOf()
    const prepared = await crypto.prepare(SIGN, from)
    if (!prepared.ok) throw new Error('refused')
    expect(prepared.request).toMatchObject({ scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path, payloadType: 'nostr-event' })
    const signed = await account.accountOperate(CONFORMANCE_ACCOUNT_ID, prepared.request)
    if (!signed.ok) throw new Error('not signed')
    const finished = await crypto.finish(SIGN, prepared.carry, signed.signature)
    expect(finished).toMatchObject({ ok: true, result: { kind: 1, content: 'hello', sig: expect.stringMatching(/^[0-9a-f]{128}$/) as unknown } })
  })

  it('takes the address the browser spells, and a different one is refused and counted', async () => {
    const strikes: string[] = []
    const key = await account.accountGetKey(CONFORMANCE_ACCOUNT_ID, { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path })
    if (!key.ok) throw new Error('no key')
    const own = await builtin.addressFromKey(key.publicKey, { path: NOSTR_CONFORMANCE.path })
    expect(await proxy(host().call, strikes).addressFromKey(key.publicKey, { path: NOSTR_CONFORMANCE.path })).toBe(own)
    expect(strikes).toEqual([])
    for (const other of [null, 'npub1other', own === null ? '' : `${own}x`]) {
      const answers = host((_fn, _answer) => other)
      expect(await proxy(answers.call, strikes).addressFromKey(key.publicKey, { path: NOSTR_CONFORMANCE.path })).toBeNull()
    }
    expect(strikes).toHaveLength(3)
  })

  it('answers no address for a key the browser cannot spell, without asking the Crypto', async () => {
    const answers = host()
    expect(await proxy(answers.call).addressFromKey(new Uint8Array(33), { path: 'm/1' })).toBeNull()
    expect(answers.calls).toEqual([])
  })

  it('sends the coin, the call as text and the key it signs with, and never a key', async () => {
    const answers = host()
    const from = await sourceOf()
    await proxy(answers.call).prepare(SIGN, from)
    const [call] = answers.calls
    expect(call?.fn).toBe('prepare')
    expect(call?.args[0]).toBe('NOSTR_0_1')
    expect(JSON.parse(call?.args[1] as string)).toEqual({ name: 'signEvent', args: [EVENT] })
    expect(call?.args[2]).toEqual({ path: from.path, scheme: from.scheme, address: from.address })
  })

  describe('a request that is not the standard\'s', () => {
    const cases: ReadonlyArray<[string, (answer: Record<string, unknown>) => unknown]> = [
      ['a field the answer does not have', (answer) => ({ ...answer, facts: [{ label: 'Pay', value: '0' }] })],
      ['a field the request does not have', (answer) => ({ ...answer, request: { ...(answer['request'] as object), hints: 'trust me' } })],
      ['another path', (answer) => ({ ...answer, request: { ...(answer['request'] as object), path: 'm/44\'/1237\'/1\'/0/0' } })],
      ['another scheme', (answer) => ({ ...answer, request: { ...(answer['request'] as object), scheme: 'secp256k1-ecdsa' } })],
      ['a payload type the code does not allow', (answer) => ({ ...answer, request: { ...(answer['request'] as object), payloadType: 'eth-digest' } })],
      ['an empty payload', (answer) => ({ ...answer, request: { ...(answer['request'] as object), payload: new Uint8Array() } })],
      ['a payload that is not bytes', (answer) => ({ ...answer, request: { ...(answer['request'] as object), payload: 'abc' } })],
      ['a payload past the most one signs', (answer) => ({ ...answer, request: { ...(answer['request'] as object), payload: new Uint8Array(300_000) } })],
      ['a context that is not words', (answer) => ({ ...answer, request: { ...(answer['request'] as object), context: { chain: 'a b' } } })],
      ['a context with another field', (answer) => ({ ...answer, request: { ...(answer['request'] as object), context: { gas: 'cheap' } } })],
      ['a carry that is not text', (answer) => ({ ...answer, carry: { pubkey: 'x' } })],
      ['no request', (answer) => ({ ok: answer['ok'], carry: answer['carry'] })]
    ]
    it.each(cases)('refuses %s and counts it', async (_name, change) => {
      const strikes: string[] = []
      const answers = host((fn, answer) => fn === 'prepare' ? change(answer as Record<string, unknown>) : answer)
      const prepared = await proxy(answers.call, strikes).prepare(SIGN, await sourceOf())
      expect(prepared).toEqual({ ok: false, reason: 'failed' })
      expect(strikes).toHaveLength(1)
    })
  })

  describe('a refusal and a failure', () => {
    it('passes on the four reasons the standard names', async () => {
      for (const reason of ['unsupported-operation', 'bad-arguments', 'unavailable', 'failed']) {
        expect(await proxy(host((_fn, _answer) => ({ ok: false, reason })).call).prepare(SIGN, await sourceOf())).toEqual({ ok: false, reason })
      }
    })

    it('turns a reason it does not know into a failure, without counting a refusal', async () => {
      const strikes: string[] = []
      expect(await proxy(host(() => ({ ok: false, reason: 'because' })).call, strikes).prepare(SIGN, await sourceOf())).toEqual({ ok: false, reason: 'failed' })
      expect(strikes).toEqual([])
    })

    it('is unavailable when the call cannot be answered or answers nothing', async () => {
      const strikes: string[] = []
      const down: CryptoCall = async () => { throw new Error('down') }
      expect(await proxy(down, strikes).prepare(SIGN, await sourceOf())).toEqual({ ok: false, reason: 'unavailable' })
      expect(await proxy(async () => 7, strikes).prepare(SIGN, await sourceOf())).toEqual({ ok: false, reason: 'unavailable' })
      expect(await proxy(down, strikes).finish(SIGN, 'carry', new Uint8Array(64))).toEqual({ ok: false, reason: 'unavailable' })
      expect(strikes).toEqual([])
    })

    it('refuses a call that is not plain data before asking', async () => {
      const answers = host()
      const bad: CryptoOperation = { name: 'signEvent', args: [{ fn: () => 1 } as never] }
      expect(await proxy(answers.call).prepare(bad, await sourceOf())).toEqual({ ok: false, reason: 'bad-arguments' })
      expect(await proxy(answers.call).finish(bad, undefined, new Uint8Array(64))).toEqual({ ok: false, reason: 'bad-arguments' })
      expect(answers.calls).toEqual([])
    })
  })

  describe('a result that is not the standard\'s', () => {
    it.each([
      ['a field the result does not have', { ok: true, result: '1', extra: 1 }],
      ['a result that is not text', { ok: true, result: 7 }],
      ['a result that is not plain data', { ok: true, result: '{not json' }]
    ])('refuses %s and counts it', async (_name, answer) => {
      const strikes: string[] = []
      expect(await proxy(async () => answer, strikes).finish(SIGN, 'carry', new Uint8Array(64))).toEqual({ ok: false, reason: 'failed' })
      expect(strikes).toHaveLength(1)
    })

    it('refuses a carry that is not the text prepare answered', async () => {
      const answers = host()
      expect(await proxy(answers.call).finish(SIGN, { pubkey: 'x' }, new Uint8Array(64))).toEqual({ ok: false, reason: 'bad-arguments' })
      expect(answers.calls).toEqual([])
    })
  })

  it('asks for what the browser\'s own Crypto of the code needs', () => {
    expect(proxy(host().call).requires).toBe(NOSTR_REQUIRES)
    expect(proxy(host().call).code).toBe('NOSTR_0_1')
  })
})
