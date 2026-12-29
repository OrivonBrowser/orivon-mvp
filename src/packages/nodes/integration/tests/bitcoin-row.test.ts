// test:changed reads src/standards/
import { describe, expect, it } from 'vitest'
import type { IntegrationCallContext, IntegrationImplementation } from '../../../../contracts/index.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import { createBitcoinRow } from '../bitcoin-row.js'
import type { BitcoinRowOptions } from '../bitcoin-row.js'
import { BITCOIN_CODE } from '../declaration.js'

const FIRST = 'https://first.test/api'
const SECOND = 'https://second.test/api'
const ADDRESS = 'bc1qesploraknownaddress000000000000000000'
const TXID = 'a'.repeat(64)
const NOW = 1_000_000
/** A transaction in form: one input, one output, no witnesses. */
const SIGNED = Uint8Array.from(('01000000' + '01' + '11'.repeat(32) + '00000000' + '00' + 'ffffffff' + '01' + '1027000000000000' + '00' + '00000000').match(/../g) as string[], (pair) => Number.parseInt(pair, 16))
const registry = createStandardRegistry(OFFICIAL_MODULES)

const text = (body: string, status = 200): { body: string, status: number } => ({ body, status })
const json = (value: unknown, status = 200): { body: string, status: number } => text(JSON.stringify(value), status)

/** The `refusal` of the page's host: an error the test can tell from every other failure. */
const refusal = (reason: string): Error => Object.assign(new Error(reason), { refused: true })

const contextOf = (over: Partial<IntegrationCallContext> = {}): IntegrationCallContext =>
  ({ depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal, use: (async () => null) as unknown as IntegrationCallContext['use'], progress: () => {}, prove: () => {}, ...over })

function rig (answers: Record<string, { body: string, status: number } | Error>, options: BitcoinRowOptions = {}) {
  const requests: Array<{ method: string, url: string, signal: boolean }> = []
  const row: IntegrationImplementation = createBitcoinRow({ refusal }, {
    now: () => NOW,
    endpoints: [FIRST, SECOND],
    fetch: async (url, init) => {
      requests.push({ method: init?.method ?? 'GET', url, signal: init?.signal instanceof AbortSignal })
      const answer = answers[url]
      if (answer === undefined) return new Response('not found', { status: 404 })
      if (answer instanceof Error) throw answer
      return new Response(answer.body, { status: answer.status })
    },
    ...options
  })
  const call = async (fn: string, ...args: unknown[]): Promise<unknown> => await (row[fn] as NonNullable<IntegrationImplementation[string]>)(contextOf(), ...args)
  return { row, call, requests }
}

/** How a call ended, as the browser reads it: answered, refused on purpose (the asker reads `invalid`), or failed (`unavailable` for a read, `timeout` for a write). */
const ended = async (promise: Promise<unknown>): Promise<'answered' | 'refused' | 'failed'> =>
  await promise.then(() => 'answered' as const, (error: { refused?: boolean }) => error.refused === true ? 'refused' as const : 'failed' as const)
const declared = (fn: string, value: unknown): boolean => registry.checkResult(BITCOIN_CODE, fn, value).ok

describe('BTC_NET_0_1 over Esplora', () => {
  const status = { confirmed: true, block_height: 849_990 }
  const answers = {
    [`${FIRST}/address/${ADDRESS}/utxo`]: json([{ txid: TXID, vout: 0, value: 12_345, status }, { txid: 'c'.repeat(64), vout: 1, value: 777, status: { confirmed: false } }]),
    [`${FIRST}/blocks/tip/height`]: text('850000'),
    [`${FIRST}/fee-estimates`]: json({ 1: 80, 3: 40, 6: 20, 144: 2 }),
    [`${FIRST}/tx/${TXID}/hex`]: text('0200aa'),
    [`${FIRST}/tx/${TXID}/status`]: json(status),
    [`${FIRST}/address/${ADDRESS}/txs`]: json([
      { txid: 'c'.repeat(64), vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 777 }], status: { confirmed: false } },
      { txid: TXID, vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 12_345 }], status }
    ])
  }

  it('provides every function of the module, and no other', () => {
    expect(Object.keys(rig(answers).row).sort()).toEqual([...registry.functionsFor(BITCOIN_CODE)].sort())
  })

  it('answers each read of the module in the shape the module declares', async () => {
    const { call } = rig(answers)
    const results: Array<[string, unknown]> = [
      ['getUTXOs', await call('getUTXOs', ADDRESS)],
      ['getBlockHeight', await call('getBlockHeight')],
      ['estimateFees', await call('estimateFees')],
      ['getAddressHistory', await call('getAddressHistory', ADDRESS)],
      ['addressActivity', await call('addressActivity', ADDRESS, 849_000)],
      ['getTransaction', await call('getTransaction', TXID)]
    ]
    for (const [fn, value] of results) expect(declared(fn, value), fn).toBe(true)
    expect(results.map(([, value]) => value)).toEqual([
      [{ txid: TXID, index: 0, sats: 12_345, height: 849_990 }, { txid: 'c'.repeat(64), index: 1, sats: 777, height: null }],
      850_000,
      { fastest: 80, fast: 40, normal: 20, economy: 2 },
      [{ txid: 'c'.repeat(64), height: null, sats: 777 }, { txid: TXID, height: 849_990, sats: 12_345 }],
      [{ txid: 'c'.repeat(64), height: null }, { txid: TXID, height: 849_990 }],
      { raw: new Uint8Array([2, 0, 0xaa]), height: 849_990, confirmations: 11 }
    ])
  })

  it('answers null for a transaction no server knows, and the shape of an unconfirmed one', async () => {
    const { call } = rig({ ...answers, [`${FIRST}/tx/${TXID}/status`]: json({ confirmed: false }) })
    expect(await call('getTransaction', 'b'.repeat(64))).toBeNull()
    expect(await call('getTransaction', TXID)).toEqual({ raw: new Uint8Array([2, 0, 0xaa]), height: null, confirmations: 0 })
  })

  it('answers what spends an output in the shape the module declares, with the spender\'s confirmations, and null for a transaction no server knows', async () => {
    const spender = 'd'.repeat(64)
    const { call } = rig({
      ...answers,
      [`${FIRST}/tx/${TXID}/outspend/0`]: json({ spent: false }),
      [`${FIRST}/tx/${TXID}/outspend/1`]: json({ spent: true, txid: spender, vin: 0, status: { confirmed: true, block_height: 849_995 } }),
      [`${FIRST}/tx/${TXID}/outspend/2`]: json({ spent: true, txid: spender, vin: 0, status: { confirmed: false } })
    })
    const unspent = await call('getOutspend', TXID, 0)
    const mined = await call('getOutspend', TXID, 1)
    const pooled = await call('getOutspend', TXID, 2)
    expect([unspent, mined, pooled, await call('getOutspend', 'b'.repeat(64), 0)]).toEqual([
      { spent: false, txid: null, height: null, confirmations: 0 },
      { spent: true, txid: spender, height: 849_995, confirmations: 6 },
      { spent: true, txid: spender, height: null, confirmations: 0 },
      null
    ])
    for (const value of [unspent, mined, pooled, null]) expect(declared('getOutspend', value)).toBe(true)
    expect(registry.checkCall(BITCOIN_CODE, 'getOutspend', [TXID, 0]).ok).toBe(true)
    expect(registry.checkCall(BITCOIN_CODE, 'getOutspend', [TXID, -1]).ok).toBe(false)
    expect(await ended(call('getOutspend', TXID, -1))).toBe('refused')
  })

  it('reads from the second server when the first cannot answer', async () => {
    const { call, requests } = rig({ [`${FIRST}/blocks/tip/height`]: new Error('offline'), [`${SECOND}/blocks/tip/height`]: text('850001') })
    expect(await call('getBlockHeight')).toBe(850_001)
    expect(requests.map((request) => request.url)).toEqual([`${FIRST}/blocks/tip/height`, `${SECOND}/blocks/tip/height`])
  })

  it('refuses what is not an address and a nonsense broadcast before any request leaves, and fails when no server answers', async () => {
    const { call, requests } = rig({})
    expect(await ended(call('getUTXOs', 'not an address'))).toBe('refused')
    expect(await ended(call('broadcastTransaction', new Uint8Array(0)))).toBe('refused')
    expect(await ended(call('broadcastTransaction', 'zz'))).toBe('refused')
    expect(await ended(call('broadcastTransaction', new Uint8Array([0])))).toBe('refused')
    expect(await ended(call('broadcastTransaction', SIGNED.subarray(0, SIGNED.length - 1)))).toBe('refused')
    expect(requests).toEqual([])
    expect(await ended(call('getBlockHeight'))).toBe('failed')
  })

  it('sends a broadcast once to the first server, and never to the second, whatever the first answers; only the explorer\'s refusal is a refusal', async () => {
    const sent = rig({ [`${FIRST}/tx`]: text(TXID) })
    const raw = SIGNED
    expect(await sent.call('broadcastTransaction', raw)).toBe(TXID)
    expect(declared('broadcastTransaction', TXID)).toBe(true)
    expect(sent.requests.map(({ method, url }) => ({ method, url }))).toEqual([{ method: 'POST', url: `${FIRST}/tx` }])
    for (const first of [new Error('reset'), text('busy', 503), text('bad-txns-inputs-missingorspent', 400)]) {
      const failed = rig({ [`${FIRST}/tx`]: first, [`${SECOND}/tx`]: text(TXID) })
      // A plain failure of a write is read as a call that may have been sent (`timeout`), which ends the walk; a refusal is `invalid`, which ends it too.
      expect(await ended(failed.call('broadcastTransaction', raw))).toBe(first instanceof Error || first.status !== 400 ? 'failed' : 'refused')
      expect(failed.requests.map(({ method, url }) => ({ method, url }))).toEqual([{ method: 'POST', url: `${FIRST}/tx` }])
    }
  })

  it('fails, and is not cut short, for an address with more history than a page the second page of which no server has', async () => {
    const page = Array.from({ length: 25 }, (_, n) => ({ txid: n.toString(16).padStart(64, '0'), vin: [{ prevout: null }], vout: [{ scriptpubkey_address: ADDRESS, value: 1 }], status: { confirmed: true, block_height: 100 - n } }))
    const { call } = rig({ [`${FIRST}/address/${ADDRESS}/txs`]: json(page) })
    // The second page does not exist on the fixture: the node cannot answer, and gives no history that stops at 25.
    expect(await ended(call('getAddressHistory', ADDRESS))).toBe('failed')
  })

  it('hands every request the signal of the call, and no deadline when the call names none', async () => {
    const { row, requests } = rig(answers)
    await (row['getBlockHeight'] as NonNullable<IntegrationImplementation[string]>)(contextOf())
    await (row['getBlockHeight'] as NonNullable<IntegrationImplementation[string]>)(contextOf({ deadlineAt: Infinity }))
    expect(requests.map((request) => request.signal)).toEqual([true, true])
  })

  it('stops when the call is no longer wanted', async () => {
    const controller = new AbortController()
    const { row } = rig({}, { fetch: async (_url, init) => await new Promise<Response>((_resolve, reject) => { init?.signal?.addEventListener('abort', () => { reject(new Error('aborted')) }) }) })
    const pending = ended(Promise.resolve((row['getBlockHeight'] as NonNullable<IntegrationImplementation[string]>)(contextOf({ signal: controller.signal }))))
    controller.abort()
    expect(await pending).toBe('failed')
  })
})
