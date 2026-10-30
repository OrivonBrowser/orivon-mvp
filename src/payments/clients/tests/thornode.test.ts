import { describe, expect, it } from 'vitest'
import { ATTEMPT_MS, MAX_RESPONSE_BYTES, ThornodeError, createThornodeClient } from '../thornode.js'
import type { ThornodeFetch } from '../thornode.js'

const BASE = 'https://node.test'
const NOW = 1_800_000_000_000
const HASH = 'AB'.repeat(32)
const DESTINATION = '0x1111111111111111111111111111111111111111'
const REFUND = 'bc1qrefundaddress0000000000000000000000'

const QUOTE = {
  inbound_address: 'bc1qvaultaddress000000000000000000000000',
  inbound_confirmation_blocks: 1,
  inbound_confirmation_seconds: 600,
  outbound_delay_blocks: 4,
  outbound_delay_seconds: 24,
  fees: { asset: 'ETH.ETH', affiliate: '0', outbound: '31000', liquidity: '6354', total: '37354', slippage_bps: 2, total_bps: 12 },
  slippage_bps: 2,
  expiry: NOW / 1000 + 900,
  warning: 'Do not cache this response.',
  notes: 'First output should be to inbound_address.',
  dust_threshold: '10000',
  recommended_min_amount_in: '26000',
  recommended_gas_rate: '3',
  gas_rate_units: 'satsperbyte',
  expected_amount_out: '5214000',
  expected_amount_out_streaming: '5219000',
  max_streaming_quantity: 0,
  total_swap_seconds: 630
}

const VAULT = { chain: 'BTC', pub_key: 'thorpub1x', address: 'bc1qvaultaddress000000000000000000000000', halted: false, global_trading_paused: false, chain_trading_paused: false, chain_lp_actions_paused: false, gas_rate: '3', gas_rate_units: 'satsperbyte', outbound_fee: '30000', dust_threshold: '10000' }
const ETH_VAULT = { ...VAULT, chain: 'ETH', address: '0x2222222222222222222222222222222222222222', router: '0x3333333333333333333333333333333333333333', gas_rate: '12', gas_rate_units: 'gwei', outbound_fee: '51000', dust_threshold: '0' }

const STATUS = {
  tx: { id: HASH, chain: 'BTC', from_address: REFUND, to_address: 'bc1qvaultaddress000000000000000000000000', coins: [{ asset: 'BTC.BTC', amount: '100000' }], memo: '=:ETH.ETH:0x1111' },
  planned_out_txs: [{ chain: 'ETH', to_address: DESTINATION.slice(2), coin: { asset: 'ETH.ETH', amount: '5100000' }, refund: false }],
  out_txs: [{ id: 'CD'.repeat(32), chain: 'ETH', from_address: '0x2222222222222222222222222222222222222222', to_address: DESTINATION, coins: [{ asset: 'ETH.ETH', amount: '5100000' }], gas: [], memo: `OUT:${HASH}` }],
  stages: {
    inbound_observed: { started: true, final_count: 1, completed: true },
    inbound_confirmation_counted: { completed: true },
    inbound_finalised: { completed: true },
    swap_status: { pending: false },
    swap_finalised: { completed: true },
    outbound_delay: { completed: true },
    outbound_signed: { completed: true }
  }
}

interface Seen { readonly url: string, readonly init: RequestInit | undefined }

function rig(answer: (url: string) => Response | Promise<Response>, options: { attemptMs?: number } = {}) {
  const seen: Seen[] = []
  const fetch: ThornodeFetch = async (url, init) => {
    seen.push({ url, init })
    return await answer(url)
  }
  const client = createThornodeClient({ fetch, endpoint: BASE, now: () => NOW, ...options })
  return { client, seen }
}

const reply = (body: unknown, status = 200): Response => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status })
const failure = async (promise: Promise<unknown>): Promise<string> => await promise.then(() => 'resolved', (error: unknown) => error instanceof ThornodeError ? error.failure : String(error))
const query = (url: string): URLSearchParams => new URL(url).searchParams

describe('a swap quote', () => {
  const request = { from: 'BTC.BTC', to: 'ETH.ETH', amount: 100_000n }

  it('reads what the node answers into bigint amounts and a deadline in milliseconds', async () => {
    const { client } = rig(() => reply(QUOTE))
    expect(await client.quote(request)).toEqual({
      expectedAmountOut: 5_214_000n,
      fees: { asset: 'ETH.ETH', affiliate: 0n, outbound: 31_000n, liquidity: 6_354n, total: 37_354n, slippageBps: 2, totalBps: 12 },
      expiresAt: NOW + 900_000,
      inboundAddress: 'bc1qvaultaddress000000000000000000000000',
      router: null,
      memo: null,
      dustThreshold: 10_000n,
      recommendedMinAmountIn: 26_000n,
      recommendedGasRate: 3n,
      gasRateUnits: 'satsperbyte',
      inboundConfirmationSeconds: 600,
      outboundDelaySeconds: 24,
      totalSwapSeconds: 630
    })
  })

  it('sends the pair and the amount and nothing else when no destination is named', async () => {
    const { client, seen } = rig(() => reply(QUOTE))
    await client.quote(request)
    expect(seen).toHaveLength(1)
    const url = new URL(seen[0]?.url ?? '')
    expect(`${url.origin}${url.pathname}`).toBe(`${BASE}/thorchain/quote/swap`)
    expect([...url.searchParams.keys()].sort()).toEqual(['amount', 'from_asset', 'to_asset'])
    expect(Object.fromEntries(url.searchParams)).toEqual({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: '100000' })
    expect(seen[0]?.init?.method).toBe('GET')
  })

  it('sends the destination, the refund address and the tolerance only when they are given, and reads the memo and router back', async () => {
    const { client, seen } = rig(() => reply({ ...QUOTE, memo: `=:ETH.ETH:${DESTINATION}:5000000`, router: '0x3333333333333333333333333333333333333333' }))
    const quote = await client.quote({ ...request, destination: DESTINATION, refundAddress: REFUND, toleranceBps: 100 })
    expect(Object.fromEntries(query(seen[0]?.url ?? ''))).toEqual({ from_asset: 'BTC.BTC', to_asset: 'ETH.ETH', amount: '100000', destination: DESTINATION, refund_address: REFUND, tolerance_bps: '100' })
    expect(quote.memo).toBe(`=:ETH.ETH:${DESTINATION}:5000000`)
    expect(quote.router).toBe('0x3333333333333333333333333333333333333333')
  })

  it('reads the fields the node leaves out when they are zero as zero, and the fees it may leave out as zero', async () => {
    const lean = { expected_amount_out: '7', expiry: NOW / 1000 + 60, fees: { asset: 'BTC.BTC', liquidity: '1', total: '1', slippage_bps: 0, total_bps: 0 } }
    const { client } = rig(() => reply(lean))
    expect(await client.quote(request)).toMatchObject({ inboundAddress: null, router: null, memo: null, dustThreshold: null, gasRateUnits: null, inboundConfirmationSeconds: 0, outboundDelaySeconds: 0, totalSwapSeconds: 0, fees: { affiliate: 0n, outbound: 0n } })
  })

  it('refuses a request that is not well formed before anything is sent', async () => {
    const { client, seen } = rig(() => reply(QUOTE))
    const bad = [
      { ...request, from: 'btc.btc' },
      { ...request, to: 'ETH.ETH/../x' },
      { ...request, to: 'BTC.BTC' },
      { ...request, amount: 0n },
      { ...request, amount: -1n },
      { ...request, amount: 10n ** 24n },
      { ...request, amount: 5 as unknown as bigint },
      { ...request, destination: 'not an address' },
      { ...request, destination: `${DESTINATION}&evil=1` },
      { ...request, refundAddress: REFUND },
      { ...request, destination: DESTINATION, refundAddress: '../..' },
      { ...request, toleranceBps: -1 },
      { ...request, toleranceBps: 10_001 },
      { ...request, toleranceBps: 1.5 }
    ]
    for (const entry of bad) expect(await failure(client.quote(entry)), JSON.stringify(entry, (_, v: unknown) => typeof v === 'bigint' ? `${String(v)}n` : v)).toBe('invalid')
    expect(seen).toEqual([])
  })

  it('answers invalid when the node refuses the quote, and unavailable for any other failure', async () => {
    expect(await failure(rig(() => reply({ code: 3, message: 'swap amount too low' }, 400)).client.quote(request))).toBe('invalid')
    expect(await failure(rig(() => reply('busy', 429)).client.quote(request))).toBe('unavailable')
    expect(await failure(rig(() => reply('broken', 500)).client.quote(request))).toBe('unavailable')
    expect(await failure(rig(() => reply('missing', 404)).client.quote(request))).toBe('unavailable')
    expect(await failure(rig(() => { throw new TypeError('fetch failed') }).client.quote(request))).toBe('unavailable')
  })

  it('refuses an answer that is not a quote', async () => {
    const answers: unknown[] = [
      'not json',
      [],
      null,
      { ...QUOTE, expected_amount_out: 5_214_000 },
      { ...QUOTE, expected_amount_out: '-5' },
      { ...QUOTE, expected_amount_out: '1'.repeat(25) },
      { ...QUOTE, expected_amount_out: undefined },
      { ...QUOTE, expiry: undefined },
      { ...QUOTE, expiry: 'soon' },
      { ...QUOTE, fees: undefined },
      { ...QUOTE, fees: { ...QUOTE.fees, asset: 'eth.eth' } },
      { ...QUOTE, fees: { ...QUOTE.fees, total: 37.354 } },
      { ...QUOTE, fees: { ...QUOTE.fees, slippage_bps: -1 } },
      { ...QUOTE, inbound_address: 'bc1q bad address' },
      { ...QUOTE, router: '0x12' },
      { ...QUOTE, memo: 'line\nbreak' },
      { ...QUOTE, memo: 'x'.repeat(251) },
      { ...QUOTE, total_swap_seconds: Number.MAX_SAFE_INTEGER },
      { ...QUOTE, inbound_confirmation_seconds: '600' }
    ]
    for (const answer of answers) expect(await failure(rig(() => reply(answer)).client.quote(request)), JSON.stringify(answer)).toBe('unavailable')
  })
})

describe('the inbound addresses', () => {
  it('lists each vault with its pauses and the router of an Ethereum one', async () => {
    const { client, seen } = rig(() => reply([VAULT, ETH_VAULT]))
    expect(await client.inboundAddresses()).toEqual([
      { chain: 'BTC', address: VAULT.address, router: null, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: 3n, gasRateUnits: 'satsperbyte', outboundFee: 30_000n, dustThreshold: 10_000n },
      { chain: 'ETH', address: ETH_VAULT.address, router: ETH_VAULT.router, halted: false, globalTradingPaused: false, chainTradingPaused: false, chainLpActionsPaused: false, gasRate: 12n, gasRateUnits: 'gwei', outboundFee: 51_000n, dustThreshold: 0n }
    ])
    expect(seen[0]?.url).toBe(`${BASE}/thorchain/inbound_addresses`)
  })

  it('reports a pause as it is, and drops a vault whose flags or fields are not what they should be', async () => {
    const paused = { ...ETH_VAULT, chain_trading_paused: true, halted: true }
    const noFlag = { ...VAULT, chain: 'DOGE', halted: undefined }
    const stringFlag = { ...VAULT, chain: 'LTC', global_trading_paused: 'false' }
    const badChain = { ...VAULT, chain: 'btc chain' }
    const badAddress = { ...VAULT, chain: 'BCH', address: 'a b' }
    const { client } = rig(() => reply([VAULT, paused, noFlag, stringFlag, badChain, badAddress, 'junk', null]))
    const listed = await client.inboundAddresses()
    expect(listed.map((entry) => entry.chain)).toEqual(['BTC', 'ETH'])
    expect(listed[1]).toMatchObject({ halted: true, chainTradingPaused: true, globalTradingPaused: false })
  })

  it('treats an empty vault address as none', async () => {
    const { client } = rig(() => reply([{ ...VAULT, address: '' }]))
    expect((await client.inboundAddresses())[0]?.address).toBeNull()
  })

  it('refuses an answer that is not a list, and one past the limit', async () => {
    expect(await failure(rig(() => reply({ chain: 'BTC' })).client.inboundAddresses())).toBe('unavailable')
    expect(await failure(rig(() => reply(Array.from({ length: 65 }, () => VAULT))).client.inboundAddresses())).toBe('unavailable')
    expect(await rig(() => reply(Array.from({ length: 64 }, () => VAULT))).client.inboundAddresses()).toHaveLength(64)
  })
})

describe('the status of a deposit', () => {
  it('reads the stages and the outbound transactions, the kind of each from its memo', async () => {
    const { client, seen } = rig(() => reply(STATUS))
    const status = await client.depositStatus(HASH.toLowerCase())
    expect(seen[0]?.url).toBe(`${BASE}/thorchain/tx/status/${HASH}`)
    expect(status).toEqual({
      inboundObserved: true,
      inboundFinalised: true,
      swapPending: false,
      swapFinalised: true,
      outboundSigned: true,
      plannedOutTxs: [{ chain: 'ETH', toAddress: DESTINATION.slice(2), asset: 'ETH.ETH', amount: 5_100_000n, refund: false }],
      outTxs: [{ id: 'CD'.repeat(32), chain: 'ETH', toAddress: DESTINATION, asset: 'ETH.ETH', amount: 5_100_000n, kind: 'out' }]
    })
  })

  it('accepts the id with a 0x prefix and asks for it in capitals without one', async () => {
    const { client, seen } = rig(() => reply(STATUS))
    await client.depositStatus(`0x${HASH.toLowerCase()}`)
    expect(seen[0]?.url).toBe(`${BASE}/thorchain/tx/status/${HASH}`)
  })

  it('reads a refund by its memo and a stage the node has not reached as not done', async () => {
    const refunded = { ...STATUS, out_txs: [{ ...STATUS.out_txs[0], memo: `REFUND:${HASH}` }, { ...STATUS.out_txs[0], memo: 'MIGRATE:1' }, { ...STATUS.out_txs[0], memo: 7 }], planned_out_txs: [{ ...STATUS.planned_out_txs[0], refund: true }], stages: { inbound_observed: { completed: true }, swap_status: { pending: true } } }
    const status = await rig(() => reply(refunded)).client.depositStatus(HASH)
    expect(status?.outTxs.map((entry) => entry.kind)).toEqual(['refund', 'other', 'other'])
    expect(status?.plannedOutTxs[0]?.refund).toBe(true)
    expect(status).toMatchObject({ inboundObserved: true, inboundFinalised: false, swapPending: true, swapFinalised: false, outboundSigned: false })
  })

  it('leaves out an outbound transaction it cannot read, and refuses a list past the limit', async () => {
    const odd = { ...STATUS, out_txs: [STATUS.out_txs[0], { id: 'x', chain: 'ETH' }, { ...STATUS.out_txs[0], coins: [] }, { ...STATUS.out_txs[0], coins: [{ asset: 'ETH.ETH', amount: 'many' }] }] }
    expect((await rig(() => reply(odd)).client.depositStatus(HASH))?.outTxs).toHaveLength(1)
    const many = { ...STATUS, out_txs: Array.from({ length: 17 }, () => STATUS.out_txs[0]) }
    expect(await failure(rig(() => reply(many)).client.depositStatus(HASH))).toBe('unavailable')
    const bare = { stages: STATUS.stages }
    expect(await rig(() => reply(bare)).client.depositStatus(HASH)).toMatchObject({ plannedOutTxs: [], outTxs: [] })
  })

  it('answers null for a deposit the node has not seen, and refuses an id that is not one before asking', async () => {
    const { client, seen } = rig(() => reply({ message: 'tx not found' }, 404))
    expect(await client.depositStatus(HASH)).toBeNull()
    expect(seen).toHaveLength(1)
    for (const bad of ['', 'abc', 'g'.repeat(64), `${HASH}00`, `../${HASH}`, `${HASH}?x=1`]) expect(await failure(client.depositStatus(bad)), bad).toBe('invalid')
    expect(seen).toHaveLength(1)
  })

  it('refuses an answer with no stages', async () => {
    expect(await failure(rig(() => reply({ tx: STATUS.tx })).client.depositStatus(HASH))).toBe('unavailable')
    expect(await failure(rig(() => reply([])).client.depositStatus(HASH))).toBe('unavailable')
  })
})

describe('caps and time', () => {
  it('cancels an answer longer than the cap and does not read it', async () => {
    let cancelled = false
    const body = new ReadableStream<Uint8Array>({
      pull(controller) { controller.enqueue(new Uint8Array(256 * 1024)) },
      cancel() { cancelled = true }
    })
    const { client } = rig(() => new Response(body, { status: 200 }))
    expect(await failure(client.inboundAddresses())).toBe('unavailable')
    expect(cancelled).toBe(true)
    expect(MAX_RESPONSE_BYTES).toBe(1024 * 1024)
  })

  it('gives up on a node that never answers once its time is up, and on the call\'s own deadline when that is sooner', async () => {
    const slow: ThornodeFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const own = createThornodeClient({ fetch: slow, endpoint: BASE, attemptMs: 30, now: () => NOW })
    expect(await failure(own.inboundAddresses())).toBe('unavailable')
    const sooner = createThornodeClient({ fetch: slow, endpoint: BASE, attemptMs: ATTEMPT_MS, now: () => NOW })
    const started = Date.now()
    expect(await failure(sooner.inboundAddresses({ deadlineAt: NOW + 40 }))).toBe('unavailable')
    expect(Date.now() - started).toBeLessThan(2_000)
  })

  it('passes on the abort of the caller as it was, not as an outage', async () => {
    const slow: ThornodeFetch = async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) })
    const client = createThornodeClient({ fetch: slow, endpoint: BASE, now: () => NOW })
    const asker = new AbortController()
    const reason = new Error('the asker left')
    const pending = client.inboundAddresses({ signal: asker.signal })
    asker.abort(reason)
    await expect(pending).rejects.toBe(reason)
  })
})
