import { describe, expect, it } from 'vitest'
import { BoltzError, createBoltzClient } from '../client.js'
import type { BoltzFetch } from '../client.js'
import { ATTEMPT_MS, MAX_RESPONSE_BYTES } from '../../../../payments/clients/bounded-fetch.js'

const BASE = 'https://boltz.test'
const NOW = 1_800_000_000_000
const KEY = `02${'11'.repeat(32)}`
const REFUND = `03${'22'.repeat(32)}`
const PAIR_HASH = 'ab'.repeat(32)
const INVOICE = `lnbc1${'q'.repeat(60)}`
const ADDRESS = `bc1p${'q'.repeat(58)}`

const PAIRS = { BTC: { BTC: { hash: PAIR_HASH, rate: 1, limits: { maximal: 25_000_000, minimal: 1_000, maximalZeroConf: 0 }, fees: { percentage: 0.1, minerFees: 462 } } } }

const SWAP = {
  id: 'Ab12Cd34Ef',
  bip21: `bitcoin:${ADDRESS}?amount=0.00102&label=Send%20to%20BTC%20lightning`,
  address: ADDRESS,
  swapTree: { claimLeaf: { version: 192, output: 'a914' + '00'.repeat(20) + '88' }, refundLeaf: { version: 192, output: '20' + '00'.repeat(32) + 'ad' } },
  claimPublicKey: KEY,
  timeoutBlockHeight: 880_000,
  acceptZeroConf: false,
  expectedAmount: 102_000
}

interface Seen { readonly url: string, readonly init: RequestInit | undefined }

function rig (answer: (url: string, init: RequestInit | undefined) => Response | Promise<Response>, options: { attemptMs?: number } = {}) {
  const seen: Seen[] = []
  const fetch: BoltzFetch = async (url, init) => {
    seen.push({ url, init })
    return await answer(url, init)
  }
  const client = createBoltzClient({ fetch, endpoint: BASE, now: () => NOW, ...options })
  return { client, seen }
}

const reply = (body: unknown, status = 200): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const failure = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: unknown) => error instanceof BoltzError ? error.failure : String(error))
const request = { invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH }

describe('the submarine pair', () => {
  it('reads the limits, the fee rate in thousandths of a percent, the miner fee and the pair hash', async () => {
    const { client, seen } = rig(() => reply(PAIRS))
    expect(await client.pairs()).toEqual({ hash: PAIR_HASH, minimalSats: 1_000, maximalSats: 25_000_000, feeMilliPercent: 100, minerFeeSats: 462 })
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe(`${BASE}/v2/swap/submarine`)
    expect(seen[0]?.init?.method).toBe('GET')
    expect(seen[0]?.init?.body).toBeUndefined()
  })

  it('reads a fee rate of a few places and refuses one with more than thousandths', async () => {
    const withRate = (percentage: number) => ({ BTC: { BTC: { ...PAIRS.BTC.BTC, fees: { percentage, minerFees: 1 } } } })
    expect((await rig(() => reply(withRate(0.025))).client.pairs()).feeMilliPercent).toBe(25)
    expect((await rig(() => reply(withRate(0))).client.pairs()).feeMilliPercent).toBe(0)
    expect(await failure(rig(() => reply(withRate(0.0001))).client.pairs())).toBe('unavailable')
    expect(await failure(rig(() => reply(withRate(-0.1))).client.pairs())).toBe('unavailable')
    expect(await failure(rig(() => reply(withRate(101))).client.pairs())).toBe('unavailable')
  })

  it('refuses an answer that is not a pair', async () => {
    const pair = PAIRS.BTC.BTC
    const wrap = (value: unknown) => ({ BTC: { BTC: value } })
    const answers: unknown[] = [
      'not json',
      [],
      null,
      {},
      { BTC: {} },
      { BTC: { BTC: [] } },
      wrap({ ...pair, hash: 'AB'.repeat(32) }),
      wrap({ ...pair, hash: 'ab' }),
      wrap({ ...pair, limits: undefined }),
      wrap({ ...pair, limits: { minimal: 0, maximal: 10 } }),
      wrap({ ...pair, limits: { minimal: 10, maximal: 9 } }),
      wrap({ ...pair, limits: { minimal: 1.5, maximal: 10 } }),
      wrap({ ...pair, limits: { minimal: '10', maximal: 100 } }),
      wrap({ ...pair, limits: { minimal: 10, maximal: Number.MAX_SAFE_INTEGER } }),
      wrap({ ...pair, fees: undefined }),
      wrap({ ...pair, fees: { percentage: '0.1', minerFees: 5 } }),
      wrap({ ...pair, fees: { percentage: 0.1, minerFees: -1 } }),
      wrap({ ...pair, fees: { percentage: 0.1, minerFees: 1e9 } }),
      wrap({ ...pair, fees: { percentage: 0.1, minerFees: { normal: 5 } } })
    ]
    for (const answer of answers) expect(await failure(rig(() => reply(answer)).client.pairs()), JSON.stringify(answer)).toBe('unavailable')
  })

  it('answers unavailable for a missing endpoint and for every failure of the service', async () => {
    expect(await failure(rig(() => reply('missing', 404)).client.pairs())).toBe('unavailable')
    expect(await failure(rig(() => reply('busy', 429)).client.pairs())).toBe('unavailable')
    expect(await failure(rig(() => reply('broken', 500)).client.pairs())).toBe('unavailable')
    expect(await failure(rig(() => { throw new TypeError('fetch failed') }).client.pairs())).toBe('unavailable')
  })
})

describe('creating a swap', () => {
  it('sends the pair, the invoice, the refund key and the pair hash as JSON and nothing else', async () => {
    const { client, seen } = rig(() => reply(SWAP))
    await client.createSubmarine(request)
    expect(seen).toHaveLength(1)
    expect(seen[0]?.url).toBe(`${BASE}/v2/swap/submarine`)
    expect(seen[0]?.init?.method).toBe('POST')
    expect(new Headers(seen[0]?.init?.headers).get('content-type')).toBe('application/json')
    expect(JSON.parse(String(seen[0]?.init?.body))).toEqual({ from: 'BTC', to: 'BTC', invoice: INVOICE, refundPublicKey: REFUND, pairHash: PAIR_HASH })
  })

  it('reads the swap the service made, trusting none of it', async () => {
    const { client } = rig(() => reply(SWAP))
    expect(await client.createSubmarine(request)).toEqual({
      id: SWAP.id,
      bip21: SWAP.bip21,
      address: ADDRESS,
      swapTree: SWAP.swapTree,
      claimPublicKey: KEY,
      timeoutBlockHeight: 880_000,
      expectedAmount: 102_000
    })
  })

  it('refuses a request that is not well formed before anything is sent', async () => {
    const { client, seen } = rig(() => reply(SWAP))
    const bad = [
      { ...request, invoice: '' },
      { ...request, invoice: 'LNBC1QQQQ' },
      { ...request, invoice: `${INVOICE}","refundPublicKey":"${KEY}` },
      { ...request, invoice: `ln${'q'.repeat(4100)}` },
      { ...request, refundPublicKey: REFUND.slice(2) },
      { ...request, refundPublicKey: `04${'22'.repeat(32)}` },
      { ...request, refundPublicKey: `03${'AB'.repeat(32)}` },
      { ...request, pairHash: 'ab' },
      { ...request, pairHash: PAIR_HASH.toUpperCase() },
      { ...request, pairHash: 5 as unknown as string },
      { ...request, invoice: 7 as unknown as string }
    ]
    for (const entry of bad) expect(await failure(client.createSubmarine(entry)), JSON.stringify(entry).slice(0, 80)).toBe('invalid')
    expect(seen).toEqual([])
  })

  it('answers invalid when the service refuses the swap, and unavailable for any other failure', async () => {
    expect(await failure(rig(() => reply({ error: 'invoice amount too low' }, 400)).client.createSubmarine(request))).toBe('invalid')
    expect(await failure(rig(() => reply({ error: 'pair hash mismatch' }, 409)).client.createSubmarine(request))).toBe('invalid')
    expect(await failure(rig(() => reply({ error: 'x' }, 422)).client.createSubmarine(request))).toBe('invalid')
    expect(await failure(rig(() => reply('busy', 429)).client.createSubmarine(request))).toBe('unavailable')
    expect(await failure(rig(() => reply('broken', 500)).client.createSubmarine(request))).toBe('unavailable')
    expect(await failure(rig(() => reply('missing', 404)).client.createSubmarine(request))).toBe('unavailable')
    expect(await failure(rig(() => { throw new TypeError('fetch failed') }).client.createSubmarine(request))).toBe('unavailable')
  })

  it('refuses an answer that is not a swap', async () => {
    const answers: unknown[] = [
      'not json',
      [],
      null,
      { ...SWAP, id: 'a b' },
      { ...SWAP, id: 'x' },
      { ...SWAP, id: undefined },
      { ...SWAP, bip21: 'https://evil.test' },
      { ...SWAP, bip21: `bitcoin:${ADDRESS}` },
      { ...SWAP, bip21: `bitcoin:${ADDRESS}?amount=1 2` },
      { ...SWAP, address: 'bc1 p' },
      { ...SWAP, address: undefined },
      { ...SWAP, swapTree: undefined },
      { ...SWAP, swapTree: { claimLeaf: SWAP.swapTree.claimLeaf } },
      { ...SWAP, swapTree: { ...SWAP.swapTree, claimLeaf: { version: 192, output: 'zz' } } },
      { ...SWAP, swapTree: { ...SWAP.swapTree, claimLeaf: { version: 192, output: 'abc' } } },
      { ...SWAP, swapTree: { ...SWAP.swapTree, claimLeaf: { version: 192, output: 'aa'.repeat(201) } } },
      { ...SWAP, swapTree: { ...SWAP.swapTree, refundLeaf: { version: 193, output: SWAP.swapTree.refundLeaf.output } } },
      { ...SWAP, swapTree: { ...SWAP.swapTree, refundLeaf: { version: '192', output: SWAP.swapTree.refundLeaf.output } } },
      { ...SWAP, claimPublicKey: KEY.slice(2) },
      { ...SWAP, claimPublicKey: `04${'11'.repeat(32)}` },
      { ...SWAP, timeoutBlockHeight: 0 },
      { ...SWAP, timeoutBlockHeight: 880_000.5 },
      { ...SWAP, timeoutBlockHeight: '880000' },
      { ...SWAP, timeoutBlockHeight: 2_000_000_001 },
      { ...SWAP, expectedAmount: 0 },
      { ...SWAP, expectedAmount: -1 },
      { ...SWAP, expectedAmount: 1.5 },
      { ...SWAP, expectedAmount: Number.MAX_SAFE_INTEGER },
      { ...SWAP, expectedAmount: '102000' }
    ]
    for (const answer of answers) expect(await failure(rig(() => reply(answer)).client.createSubmarine(request)), JSON.stringify(answer).slice(0, 100)).toBe('unavailable')
  })
})

describe('the status of a swap', () => {
  it('reads the word the service uses for where the swap is', async () => {
    const { client, seen } = rig(() => reply({ status: 'transaction.mempool' }))
    expect(await client.swapStatus('Ab12Cd34Ef')).toEqual({ status: 'transaction.mempool' })
    expect(seen[0]?.url).toBe(`${BASE}/v2/swap/Ab12Cd34Ef`)
    expect(seen[0]?.init?.method).toBe('GET')
  })

  it('answers null for a swap the service does not know, and refuses an id that is not one before asking', async () => {
    const { client, seen } = rig(() => reply({ error: 'could not find swap' }, 404))
    expect(await client.swapStatus('Ab12Cd34Ef')).toBeNull()
    expect(seen).toHaveLength(1)
    for (const bad of ['', 'abc', '../submarine', 'Ab12Cd34Ef?x=1', 'Ab12 Cd34', 'a'.repeat(33)]) expect(await failure(client.swapStatus(bad)), bad).toBe('invalid')
    expect(await failure(client.swapStatus(7 as unknown as string))).toBe('invalid')
    expect(seen).toHaveLength(1)
  })

  it('refuses an answer with no status or one that is not a word', async () => {
    for (const answer of ['not json', [], { status: 5 }, { status: '' }, { status: 'x y' }, { status: `a${'b'.repeat(80)}` }, {}]) expect(await failure(rig(() => reply(answer)).client.swapStatus('Ab12Cd34Ef')), JSON.stringify(answer)).toBe('unavailable')
  })
})

describe('caps and time', () => {
  it('cancels an answer longer than the cap and does not read it', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull (controller) { controller.enqueue(new Uint8Array(256 * 1024)) },
      cancel () { cancelled = true }
    })
    const { client } = rig(() => new Response(body, { status: 200 }))
    expect(await failure(client.pairs())).toBe('unavailable')
    expect(cancelled).toBe(true)
    expect(MAX_RESPONSE_BYTES).toBe(1024 * 1024)
  })

  it('gives up on a service that never answers once its time is up, and on the call\'s own deadline when that is sooner', async () => {
    const slow: BoltzFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const own = createBoltzClient({ fetch: slow, endpoint: BASE, attemptMs: 30, now: () => NOW })
    expect(await failure(own.pairs())).toBe('unavailable')
    const sooner = createBoltzClient({ fetch: slow, endpoint: BASE, attemptMs: ATTEMPT_MS, now: () => NOW })
    const started = Date.now()
    expect(await failure(sooner.pairs({ deadlineAt: NOW + 40 }))).toBe('unavailable')
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('passes on the abort of the caller as it was, not as an outage', async () => {
    const slow: BoltzFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const client = createBoltzClient({ fetch: slow, endpoint: BASE, now: () => NOW })
    const asker = new AbortController()
    const reason = new Error('the asker left')
    const pending = client.pairs({ signal: asker.signal })
    asker.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })
})
