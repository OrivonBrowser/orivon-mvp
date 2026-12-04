// test:changed reads src/standards/
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { BOLTZ_CODE, BOLTZ_SERVER } from '../declaration.js'
import { createBoltzRow } from '../boltz-row.js'
import type { BoltzRowOptions } from '../boltz-row.js'

const ENDPOINT = 'https://boltz.test'
const NOW = 1_800_000_000_000
const KEY = `02${'11'.repeat(32)}`
const REFUND = `03${'22'.repeat(32)}`
const PAIR_HASH = 'ab'.repeat(32)
const INVOICE = `lnbc1${'q'.repeat(60)}`
const ADDRESS = `bc1p${'q'.repeat(58)}`
const registry = createStandardRegistry(OFFICIAL_MODULES)

const PAIRS = { BTC: { BTC: { hash: PAIR_HASH, rate: 1, limits: { maximal: 25_000_000, minimal: 1_000, maximalZeroConf: 0 }, fees: { percentage: 0.1, minerFees: 462 } } } }
const SWAP = {
  id: 'Ab12Cd34Ef',
  bip21: `bitcoin:${ADDRESS}?amount=0.00102&label=Send%20to%20BTC%20lightning`,
  address: ADDRESS,
  swapTree: { claimLeaf: { version: 192, output: 'a914' + '00'.repeat(20) + '88' }, refundLeaf: { version: 192, output: '20' + '00'.repeat(32) + 'ad' } },
  claimPublicKey: KEY,
  timeoutBlockHeight: 880_000,
  expectedAmount: 102_000
}
const REQUEST = { invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH }

const json = (value: unknown, status = 200): { body: string, status: number } => ({ body: JSON.stringify(value), status })

type Answers = (url: string, init: RequestInit | undefined) => { body: string, status: number } | Error | undefined

/** The `refusal` of the page's host: an error the test can tell from every other failure. */
const refusal = (reason: string): Error => Object.assign(new Error(reason), { refused: true })

const contextOf = (over: Partial<IntegrationCallContext> = {}): IntegrationCallContext =>
  ({ depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal, use: (async () => null) as unknown as IntegrationCallContext['use'], progress: () => {}, prove: () => {}, ...over })

function rig (answers: Answers, options: BoltzRowOptions = {}) {
  const requests: string[] = []
  const inits: Array<RequestInit | undefined> = []
  const row: IntegrationImplementation = createBoltzRow({ refusal }, {
    now: () => NOW,
    endpoint: ENDPOINT,
    fetch: async (url, init) => {
      requests.push(url)
      inits.push(init)
      const answer = answers(url, init)
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...options
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await (row[fn] as NonNullable<IntegrationImplementation[string]>)(contextOf(), ...args)
  return { row, call, requests, inits }
}

/** How a call ended: its value, a refusal (the asker reads `invalid`), or any other failure (the browser reads the node as unable to answer, and a write as a `timeout`). */
const ended = async (promise: Promise<unknown>): Promise<'resolved' | 'refused' | 'failed'> =>
  await promise.then(() => 'resolved' as const, (error: { refused?: boolean }) => error.refused === true ? 'refused' as const : 'failed' as const)
const declared = (fn: string, value: unknown): boolean => registry.checkResult(BOLTZ_CODE, fn, value).ok
const ok: Answers = (url, init) => url.endsWith('/v2/swap/submarine') ? (init?.method === 'POST' ? json(SWAP) : json(PAIRS)) : url.includes('/v2/swap/') ? json({ status: 'swap.created' }) : undefined

describe('BOLTZ_NET_0_1 over Boltz', () => {
  it('answers each function of the module in the shape the module declares', async () => {
    const { call } = rig(ok)
    const pairs = await call('pairs')
    const swap = await call('createSubmarine', REQUEST)
    const status = await call('swapStatus', 'Ab12Cd34Ef')
    expect(declared('pairs', pairs)).toBe(true)
    expect(declared('createSubmarine', swap)).toBe(true)
    expect(declared('swapStatus', status)).toBe(true)
    expect(pairs).toEqual({ hash: PAIR_HASH, minimalSats: 1_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 })
    expect(swap).toEqual({ id: 'Ab12Cd34Ef', bip21: SWAP.bip21, address: ADDRESS, swapTree: SWAP.swapTree, claimPublicKey: KEY, timeoutBlockHeight: 880_000, expectedAmount: 102_000 })
    expect(status).toEqual({ status: 'swap.created' })
  })

  it('answers null for a swap the service does not know', async () => {
    const { call } = rig(() => json({ error: 'could not find swap' }, 404))
    expect(await call('swapStatus', 'Ab12Cd34Ef')).toBeNull()
  })

  it('asks for the pairs with a GET that carries nothing, and for a swap with a POST of the invoice, the key and the hash alone', async () => {
    const { call, requests, inits } = rig(ok)
    await call('pairs')
    await call('createSubmarine', { ...REQUEST, extra: 'dropped' })
    expect(requests).toEqual([`${ENDPOINT}/v2/swap/submarine`, `${ENDPOINT}/v2/swap/submarine`])
    expect(inits.map((init) => init?.method)).toEqual(['GET', 'POST'])
    expect(inits[0]?.body).toBeUndefined()
    expect(JSON.parse(String(inits[1]?.body))).toEqual({ from: 'BTC', to: 'BTC', invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH })
  })

  it('refuses what is not a well formed request before it asks, and says why in no words of the service', async () => {
    const { call, requests } = rig(ok)
    expect(await ended(call('createSubmarine', null))).toBe('refused')
    expect(await ended(call('createSubmarine', {}))).toBe('refused')
    expect(await ended(call('createSubmarine', { ...REQUEST, invoice: 5 }))).toBe('refused')
    expect(await ended(call('createSubmarine', { ...REQUEST, invoice: 'not an invoice' }))).toBe('refused')
    expect(await ended(call('createSubmarine', { ...REQUEST, refundPublicKey: KEY.slice(2) }))).toBe('refused')
    expect(await ended(call('createSubmarine', { ...REQUEST, pairHash: 'ab' }))).toBe('refused')
    expect(await ended(call('swapStatus', '../x'))).toBe('refused')
    expect(requests).toEqual([])
  })

  it('refuses a swap the service refuses, which is no failure of the service', async () => {
    for (const status of [400, 401, 403, 409, 422]) {
      const { call } = rig(() => json({ error: 'pair hash mismatch' }, status))
      expect(await ended(call('createSubmarine', REQUEST)), String(status)).toBe('refused')
    }
  })

  it('fails the creation of a swap that went wrong after the request may have left, as any failure and never as a refusal', async () => {
    for (const answer of [{ body: 'busy', status: 503 }, new Error('reset'), json({ id: 5 })]) {
      const { call, requests } = rig(() => answer)
      expect(await ended(call('createSubmarine', REQUEST))).toBe('failed')
      expect(requests).toHaveLength(1)
    }
  })

  it('fails a read the service cannot answer or answers with what is not an answer', async () => {
    expect(await ended(rig(() => ({ body: 'busy', status: 503 })).call('pairs'))).toBe('failed')
    expect(await ended(rig(() => new Error('reset')).call('pairs'))).toBe('failed')
    expect(await ended(rig(() => json({ BTC: { BTC: { hash: 5 } } })).call('pairs'))).toBe('failed')
    expect(await ended(rig(() => ({ body: 'busy', status: 500 })).call('swapStatus', 'Ab12Cd34Ef'))).toBe('failed')
    expect(await ended(rig(ok).call('pairs'))).toBe('resolved')
  })

  it('follows no redirect', async () => {
    const redirect = rig(() => ({ body: '', status: 302 }))
    expect(await ended(redirect.call('pairs'))).toBe('failed')
    expect(redirect.requests).toEqual([`${ENDPOINT}/v2/swap/submarine`])
    expect(redirect.inits.map((init) => init?.redirect)).toEqual(['manual'])
  })

  it('fails on a redirect the fetch reports as an opaque one', async () => {
    const opaque = rig(ok, { fetch: async () => ({ status: 0, type: 'opaqueredirect', ok: false, body: null }) as unknown as Response })
    expect(await ended(opaque.call('pairs'))).toBe('failed')
  })

  it('asks only its own origin, the public Boltz API unless another is named, and that is the one server its declaration holds it to', async () => {
    const stray = rig(ok)
    await stray.call('pairs')
    expect(stray.requests.every((url) => url.startsWith(`${ENDPOINT}/`))).toBe(true)
    const requested: string[] = []
    const row = createBoltzRow({ refusal }, { fetch: async (url) => { requested.push(url); return new Response(JSON.stringify(PAIRS)) } })
    await (row['pairs'] as NonNullable<IntegrationImplementation[string]>)(contextOf())
    expect(requested).toEqual(['https://api.boltz.exchange/v2/swap/submarine'])
    expect(BOLTZ_SERVER).toBe('api.boltz.exchange:443')
  })

  it('gives its server the call\'s signal and deadline, and none when the call names none', async () => {
    const seen: Array<AbortSignal | null | undefined> = []
    const { call } = rig((_url, init) => { seen.push(init?.signal); return json(PAIRS) })
    await call('pairs')
    expect(seen).toHaveLength(1)
    expect(seen[0]).toBeDefined()
    const row = createBoltzRow({ refusal }, { endpoint: ENDPOINT, fetch: async () => new Response(JSON.stringify(PAIRS)) })
    await expect((row['pairs'] as NonNullable<IntegrationImplementation[string]>)(contextOf({ deadlineAt: Number.POSITIVE_INFINITY }))).resolves.toMatchObject({ hash: PAIR_HASH })
  })
})
