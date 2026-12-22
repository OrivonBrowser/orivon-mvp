import { describe, expect, it } from 'vitest'
import type { CryptoOperation, CryptoProvider, SigningSource } from '../../../wallet/crypto.js'
import type { SignRequest } from '../../../wallet/account.js'
import { createConformanceAccount, CONFORMANCE_ACCOUNT_ID, NOSTR_CONFORMANCE } from '../../../wallet/nostr/conformance.js'
import { NOSTR_REQUIRES, NOSTR_SCHEME } from '../../../wallet/nostr/nostr-code.js'
import { createNostrCrypto } from '../../../packages/wallet/nostr/crypto.js'
import { createIntegrationCrypto } from '../integration-crypto.js'
import type { CryptoCall } from '../integration-crypto.js'
import { HOST_FACTS, rulesHost } from './crypto-host.js'
import type { Tweak } from './crypto-host.js'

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

const host = (tweak?: Tweak): ReturnType<typeof rulesHost> => rulesHost(builtin, tweak)

function proxy (call: CryptoCall, strikes: string[] = []): CryptoProvider {
  return createIntegrationCrypto({ code: 'NOSTR_0_1', by: { id: 'row-1', name: 'Test Nostr' }, requires: NOSTR_REQUIRES, builtin, call, strike: (reason) => { strikes.push(reason) } })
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

describe('an installed Crypto reads the request it prepared', () => {
  const request: SignRequest = { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path, payloadType: 'nostr-event', payload: new TextEncoder().encode('{}'), context: {} }
  const reads = (tweak?: Tweak, strikes: string[] = []): Promise<Awaited<ReturnType<CryptoProvider['read']>>> => proxy(host(tweak).call, strikes).read(request)

  it('is named as the reader and is not the browser', () => {
    expect(proxy(host().call).by).toEqual({ id: 'row-1', name: 'Test Nostr', browser: false })
  })

  it('answers the facts it was asked, as plain text', async () => {
    expect(await reads()).toEqual({ ok: true, facts: { headline: 'Sign a note', rows: [{ label: 'Note', value: 'hello' }], chips: [] } })
  })

  it('sends the request exactly as it will be signed, and nothing of the call', async () => {
    const answers = host()
    await proxy(answers.call).read(request)
    expect(answers.calls).toEqual([{ fn: 'read', args: ['NOSTR_0_1', { scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path, payloadType: 'nostr-event', payload: request.payload, context: {} }, [], null, null] }])
  })

  it('sends beside it the keys the wallet pinned for the request, as plain bytes it copies, and no key when it pinned none', async () => {
    const answers = host()
    const publicKey = new Uint8Array(33).fill(2)
    await proxy(answers.call).read(request, undefined, [{ scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path, publicKey }])
    const sent = answers.calls[0]?.args[2] as Array<{ scheme: string, path: string, publicKey: Uint8Array }>
    expect(sent).toEqual([{ scheme: NOSTR_SCHEME, path: NOSTR_CONFORMANCE.path, publicKey }])
    expect(sent[0]?.publicKey).not.toBe(publicKey)
  })

  it.each([
    ['a field the facts do not have', { ok: true, facts: { headline: 'x', rows: [], chips: [], risk: 'low' } }],
    ['an empty headline', { ok: true, facts: { headline: '  ', rows: [], chips: [] } }],
    ['a headline past its bound', { ok: true, facts: { headline: 'x'.repeat(161), rows: [], chips: [] } }],
    ['a row that is not a label and a value', { ok: true, facts: { headline: 'x', rows: [{ label: 'a' }], chips: [] } }],
    ['a row with a field it does not have', { ok: true, facts: { headline: 'x', rows: [{ label: 'a', value: 'b', shell: true }], chips: [] } }],
    ['a label past its bound', { ok: true, facts: { headline: 'x', rows: [{ label: 'x'.repeat(41), value: 'b' }], chips: [] } }],
    ['more rows than the standard allows', { ok: true, facts: { headline: 'x', rows: Array.from({ length: 81 }, () => ({ label: 'a', value: 'b' })), chips: [] } }],
    ['a caution that reassures', { ok: true, facts: { headline: 'x', rows: [], chips: [{ kind: 'safe', text: 'fine' }] } }],
    ['more cautions than the standard allows', { ok: true, facts: { headline: 'x', rows: [], chips: Array.from({ length: 5 }, () => ({ kind: 'caution', text: 'a' })) } }],
    ['facts that are text', { ok: true, facts: 'Sign a note' }],
    ['a field the answer does not have', { ok: true, facts: HOST_FACTS, extra: 1 }]
  ])('refuses %s and counts it against the Crypto', async (_name, answer) => {
    const strikes: string[] = []
    expect(await reads((fn, was) => fn === 'read' ? answer : was, strikes)).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toHaveLength(1)
  })

  it('says what a refusal of the Crypto says, among the four it may give, and counts nothing', async () => {
    const strikes: string[] = []
    expect(await reads((fn, was) => fn === 'read' ? { ok: false, reason: 'unavailable' } : was, strikes)).toEqual({ ok: false, reason: 'unavailable' })
    expect(await reads((fn, was) => fn === 'read' ? { ok: false, reason: 'bad-signature' } : was, strikes)).toEqual({ ok: false, reason: 'failed' })
    expect(strikes).toEqual([])
  })

  it('is unavailable when the Crypto cannot be asked', async () => {
    expect(await proxy(async () => { throw new Error('asleep') }).read(request)).toEqual({ ok: false, reason: 'unavailable' })
  })
})

describe('an installed Crypto finishes with the keys asked of the Account', () => {
  it('hands the keys with the signature, copied, and at most the standard allows', async () => {
    const answers = host()
    const crypto = proxy(answers.call)
    const from = await sourceOf()
    const prepared = await crypto.prepare(SIGN, from)
    if (!prepared.ok) throw new Error('refused')
    const signed = await account.accountOperate(CONFORMANCE_ACCOUNT_ID, prepared.request)
    if (!signed.ok) throw new Error('not signed')
    const key = new Uint8Array(32).fill(7)
    await crypto.finish(SIGN, prepared.carry, signed.signature, Array.from({ length: 70 }, (_, at) => ({ scheme: NOSTR_SCHEME, path: `m/${String(at)}`, publicKey: key })))
    const sent = answers.calls.find((call) => call.fn === 'finish')?.args[4] as Array<{ publicKey: Uint8Array }>
    expect(sent).toHaveLength(64)
    expect(sent[0]?.publicKey).toEqual(key)
    expect(sent[0]?.publicKey).not.toBe(key)
  })

  it('takes bad-signature as the Crypto\'s refusal and any other word as a failure', async () => {
    const crypto = proxy(host((fn, was) => fn === 'finish' ? { ok: false, reason: 'bad-signature' } : was).call)
    expect(await crypto.finish(SIGN, undefined, new Uint8Array(64))).toEqual({ ok: false, reason: 'bad-signature' })
    const other = proxy(host((fn, was) => fn === 'finish' ? { ok: false, reason: 'nonsense' } : was).call)
    expect(await other.finish(SIGN, undefined, new Uint8Array(64))).toEqual({ ok: false, reason: 'failed' })
  })
})
