// EIP-5792 (`wallet_sendCalls`, `wallet_getCallsStatus`, `wallet_showCallsStatus`, `wallet_getCapabilities`) as this browser serves it: a batch runs as a
// series of transactions, one after another, never atomically. The codes and shapes here are the ones EIP-5792 lists (Final, read when this was written).
import { describe, expect, it } from 'vitest'
import { planRequest, ProviderRpcError } from '../eip1193.js'
import type { EthereumPlan } from '../eip1193.js'
import { callsIdOf, callsStatusOf, includedSteps, seriesIdOf } from '../eip5792.js'

const ADDRESS = '0x9858EfFD232B4033E47d90003D41EC34EcaEda94'
const TARGET = '0x00000000000000000000000000000000000000c1'
const OTHER = '0x1111111111111111111111111111111111111111'

const SEPOLIA = 11_155_111

function refusal (method: string, params?: unknown, chain?: number): ProviderRpcError {
  try {
    planRequest({ method, ...(params === undefined ? {} : { params }) }, chain)
  } catch (error) {
    expect(error).toBeInstanceOf(ProviderRpcError)
    return error as ProviderRpcError
  }
  throw new Error(`${method} was planned`)
}

const plan = (method: string, params?: unknown, chain?: number): EthereumPlan => planRequest({ method, ...(params === undefined ? {} : { params }) }, chain)

/** The steps of the series a `wallet_sendCalls` is planned as. */
function stepsOf (planned: EthereumPlan): readonly object[] {
  if (planned.kind !== 'send-calls') throw new Error(`planned as ${planned.kind}`)
  return planned.series.steps
}

/** What viem's `sendCalls` sends, with the three calls of a flow: no capabilities, no id, `atomicRequired` false. */
const request = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  version: '2.0.0',
  from: ADDRESS,
  chainId: '0x1',
  atomicRequired: false,
  calls: [
    { to: TARGET, data: '0x095ea7b3', value: '0x0' },
    { to: OTHER, value: '0xde0b6b3a7640000' },
    { to: TARGET, data: '0xdeadbeef' }
  ],
  ...over
})

describe('wallet_getCapabilities', () => {
  it('says the browser does not send a batch atomically, for the chain it serves and no other', () => {
    expect(plan('wallet_getCapabilities', [ADDRESS])).toEqual({ kind: 'capabilities', address: ADDRESS, result: { '0x1': { atomic: { status: 'unsupported' } } } })
    expect(plan('wallet_getCapabilities', [ADDRESS, ['0x1']])).toMatchObject({ result: { '0x1': { atomic: { status: 'unsupported' } } } })
    // A chain it does not serve is left out of the answer, never an error.
    expect(plan('wallet_getCapabilities', [ADDRESS, ['0x89', '0x1']])).toMatchObject({ result: { '0x1': { atomic: { status: 'unsupported' } } } })
    expect(plan('wallet_getCapabilities', [ADDRESS, ['0x89']])).toMatchObject({ result: {} })
  })

  it('says it for the chain of the wallet, whatever it is: on Sepolia the answer names Sepolia and leaves mainnet out', () => {
    expect(plan('wallet_getCapabilities', [ADDRESS], SEPOLIA)).toEqual({ kind: 'capabilities', address: ADDRESS, result: { '0xaa36a7': { atomic: { status: 'unsupported' } } } })
    expect(plan('wallet_getCapabilities', [ADDRESS, ['0x1', '0xaa36a7']], SEPOLIA)).toMatchObject({ result: { '0xaa36a7': { atomic: { status: 'unsupported' } } } })
    expect(Object.keys((plan('wallet_getCapabilities', [ADDRESS, ['0x1', '0xaa36a7']], SEPOLIA) as { result: object }).result)).toEqual(['0xaa36a7'])
    expect(plan('wallet_getCapabilities', [ADDRESS, ['0x1']], SEPOLIA)).toMatchObject({ result: {} })
  })

  it('never answers supported or ready', () => {
    const answer = JSON.stringify((plan('wallet_getCapabilities', [ADDRESS]) as { result: unknown }).result)
    expect(answer).not.toMatch(/"status":"(supported|ready)"/)
    expect(answer).toContain('"unsupported"')
  })

  it('refuses a request it cannot parse with -32602: no address, a bad address, a chain list that is not hexadecimal quantities, a third parameter', () => {
    for (const params of [undefined, [], [null], [OTHER.slice(2)], [ADDRESS, 'x'], [ADDRESS, ['1']], [ADDRESS, ['0x01']], [ADDRESS, [1]], [ADDRESS, ['0x1'], 1]]) {
      expect(refusal('wallet_getCapabilities', params).code, JSON.stringify(params)).toBe(-32602)
    }
  })
})

describe('wallet_sendCalls', () => {
  it('maps the three calls of a flow to a series of three steps on the chain of the request, with no condition, gas or label', () => {
    const planned = plan('wallet_sendCalls', [request()])
    expect(planned).toEqual({
      kind: 'send-calls',
      id: undefined,
      from: ADDRESS,
      series: {
        chainId: 1,
        steps: [
          { to: TARGET, data: new Uint8Array([0x09, 0x5e, 0xa7, 0xb3]), value: '0x0' },
          { to: OTHER, value: '0xde0b6b3a7640000' },
          { to: TARGET, data: new Uint8Array([0xde, 0xad, 0xbe, 0xef]) }
        ]
      }
    })
    for (const step of stepsOf(planned)) expect(Object.keys(step).sort().every((key) => ['data', 'to', 'value'].includes(key))).toBe(true)
  })

  it('accepts a request with no from, an id of the site and an empty data, and takes the id as the site wrote it', () => {
    expect(plan('wallet_sendCalls', [request({ from: undefined, id: 'order-7', calls: [{ to: TARGET, data: '0x' }] })])).toEqual({
      kind: 'send-calls', id: 'order-7', from: undefined, series: { chainId: 1, steps: [{ to: TARGET }] }
    })
  })

  it('refuses atomicRequired with 5760, and never plans a series for it', () => {
    expect(refusal('wallet_sendCalls', [request({ atomicRequired: true })]).code).toBe(5760)
  })

  it('refuses more than eight calls with 5740 and accepts eight', () => {
    const calls = (count: number): object[] => Array.from({ length: count }, (_, at) => ({ to: TARGET, data: `0x${at.toString(16).padStart(2, '0')}` }))
    expect(refusal('wallet_sendCalls', [request({ calls: calls(9) })]).code).toBe(5740)
    expect(refusal('wallet_sendCalls', [request({ calls: calls(200) })]).code).toBe(5740)
    expect(stepsOf(plan('wallet_sendCalls', [request({ calls: calls(8) })]))).toHaveLength(8)
  })

  it('refuses a chain that is not one the browser serves with 5710, and a chain that is not a quantity with -32602', () => {
    expect(refusal('wallet_sendCalls', [request({ chainId: '0x89' })]).code).toBe(5710)
    expect(refusal('wallet_sendCalls', [request({ chainId: '0xaa36a7' })]).code).toBe(5710)
    expect(refusal('wallet_sendCalls', [request({ chainId: '0x1' })], SEPOLIA).code, 'the wallet is on Sepolia').toBe(5710)
    expect(plan('wallet_sendCalls', [request({ chainId: '0xaa36a7' })], SEPOLIA)).toMatchObject({ kind: 'send-calls', series: { chainId: SEPOLIA } })
    for (const chainId of [1, '1', '0x', '0x01', '0x0', 'zz', undefined, null]) expect(refusal('wallet_sendCalls', [request({ chainId })]).code, String(chainId)).toBe(-32602)
  })

  it('refuses a capability that is not marked optional with 5700, at the top and on a call, and ignores one marked optional', () => {
    expect(refusal('wallet_sendCalls', [request({ capabilities: { paymasterService: { url: 'https://pay.example' } } })]).code).toBe(5700)
    expect(refusal('wallet_sendCalls', [request({ capabilities: { paymasterService: { url: 'https://pay.example', optional: false } } })]).code).toBe(5700)
    expect(refusal('wallet_sendCalls', [request({ calls: [{ to: TARGET, capabilities: { memo: { text: 'x' } } }] })]).code).toBe(5700)
    expect(plan('wallet_sendCalls', [request({ capabilities: { paymasterService: { url: 'https://pay.example', optional: true }, dataSuffix: { value: '0x12', optional: true } } })])).toMatchObject({ kind: 'send-calls' })
    expect(plan('wallet_sendCalls', [request({ calls: [{ to: TARGET, capabilities: { memo: { text: 'x', optional: true } } }] })])).toMatchObject({ kind: 'send-calls' })
  })

  it('refuses what it cannot parse with -32602, before it says anything of atomicity, chain or capabilities', () => {
    const bad: unknown[] = [
      undefined, [], [null], ['x'], [[]], [request(), request()],
      [request({ version: '1.0' })], [request({ version: undefined })], [request({ version: 2 })],
      [request({ atomicRequired: undefined })], [request({ atomicRequired: 'false' })], [request({ forceAtomic: false })],
      [request({ from: 'me' })], [request({ from: OTHER.slice(2) })],
      [request({ id: '' })], [request({ id: 5 })], [request({ id: 'x'.repeat(8195) })],
      [request({ calls: undefined })], [request({ calls: [] })], [request({ calls: 'x' })], [request({ calls: [null] })], [request({ calls: [[]] })],
      [request({ calls: [{ data: '0x12' }] })], [request({ calls: [{ to: 'x' }] })], [request({ calls: [{ to: TARGET, data: '12' }] })], [request({ calls: [{ to: TARGET, data: '0x1' }] })],
      [request({ calls: [{ to: TARGET, value: '12' }] })], [request({ calls: [{ to: TARGET, value: '0x' }] })], [request({ calls: [{ to: TARGET, value: 5 }] })],
      [request({ calls: [{ to: TARGET, gas: '0x5208' }] })], [request({ calls: [{ to: TARGET, data: `0x${'ab'.repeat(65_537)}` }] })],
      [request({ capabilities: 'x' })], [request({ capabilities: [] })], [request({ capabilities: { memo: 1 } })], [request({ capabilities: { memo: { optional: 'yes' } } })],
      [request({ calls: [{ to: TARGET, capabilities: 'x' }] })],
      [request({ chainId: '0x89', atomicRequired: 'x' })]
    ]
    for (const params of bad) expect(refusal('wallet_sendCalls', params).code, JSON.stringify(params)?.slice(0, 120)).toBe(-32602)
    // A request that is wrong in shape is -32602 even when it also asks for atomicity, another chain or a capability.
    expect(refusal('wallet_sendCalls', [request({ atomicRequired: true, calls: [] })]).code).toBe(-32602)
    expect(refusal('wallet_sendCalls', [request({ chainId: '0x89', calls: [{ data: '0x12' }] })]).code).toBe(-32602)
    expect(refusal('wallet_sendCalls', [request({ capabilities: { a: { url: 'x' } }, calls: [{ to: 'x' }] })]).code).toBe(-32602)
  })

  it('refuses a call without a to address, which would create a contract, and a field it does not know, with words that name neither the site nor an address', () => {
    const creation = refusal('wallet_sendCalls', [request({ calls: [{ data: '0x6080' }] })])
    expect(creation.code).toBe(-32602)
    expect(creation.message).toMatch(/contract/i)
    expect(refusal('wallet_sendCalls', [request({ chainId: '0x89' })]).message).not.toContain('0x89')
  })
})

describe('the id of a batch', () => {
  it('writes the id a series has as a hexadecimal string of its own bytes, and reads only what it wrote', () => {
    const series = '3f2b8c1e-6a4d-4e79-9c0a-0b6d1f2a7e55'
    const id = callsIdOf(series)
    expect(id).toBe(`0x${Buffer.from(series).toString('hex')}`)
    expect(id.length).toBeLessThanOrEqual(8194)
    expect(seriesIdOf(id)).toBe(series)
    for (const text of ['', '0x', '0xzz', '0x0', id.toUpperCase().replace('0X', '0x'), `${id}00`, '0xff', 'order-7', series]) expect(seriesIdOf(text), text).toBeUndefined()
    expect(seriesIdOf(`0x${'61'.repeat(65)}`)).toBeUndefined()
  })
})

describe('wallet_getCallsStatus and wallet_showCallsStatus', () => {
  it('takes one id', () => {
    expect(plan('wallet_getCallsStatus', ['0xabcd'])).toEqual({ kind: 'calls-status', id: '0xabcd' })
    expect(plan('wallet_showCallsStatus', ['0xabcd'])).toEqual({ kind: 'show-calls', id: '0xabcd' })
    for (const method of ['wallet_getCallsStatus', 'wallet_showCallsStatus']) {
      for (const params of [undefined, [], [''], [5], [null], ['0x1', '0x2'], ['x'.repeat(8195)]]) expect(refusal(method, params).code, `${method} ${JSON.stringify(params)}`).toBe(-32602)
    }
  })
})

const HASH = (at: number): string => `0x${at.toString(16).padStart(2, '0').repeat(32)}`
const BLOCK = (at: number): string => `0x${(at + 0x80).toString(16).repeat(32)}`

/** What the browser's own `seriesStatus` answers for a step, and what a node answers for the receipt of one it mined. */
const waiting = { state: 'waiting', hash: null, block: null, cost: null, reason: null, check: null, error: null }
const mined = (at: number): object => ({ state: 'mined', hash: HASH(at), block: 100 + at, cost: '0x1', reason: null, check: null, error: null })
const reverted = (at: number): object => ({ state: 'failed', hash: HASH(at), block: 100 + at, cost: '0x1', reason: 'reverted', check: null, error: 'x' })
const stopped = (reason: string): object => ({ state: 'failed', hash: HASH(9), block: null, cost: null, reason, check: null, error: 'x' })
const skipped = { state: 'skipped', hash: null, block: null, cost: null, reason: null, check: null, error: null }
const record = (state: string, steps: object[]): object => ({ id: '3f2b8c1e-6a4d-4e79-9c0a-0b6d1f2a7e55', state, chainId: 1, steps })
const receipt = (at: number, status: '0x1' | '0x0' = '0x1'): object => ({
  transactionHash: HASH(at), blockHash: BLOCK(at), blockNumber: `0x${(100 + at).toString(16)}`, status, gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', contractAddress: null,
  logs: [{ address: TARGET, topics: [HASH(7)], data: '0xabcd', blockNumber: `0x${(100 + at).toString(16)}`, transactionHash: HASH(at), logIndex: '0x0', removed: false }]
})

const statusOf = (state: string, steps: object[], receipts: object[] = []): { status: number, receipts: unknown } => callsStatusOf('0xaa', record(state, steps), receipts) as unknown as { status: number, receipts: unknown }

describe('the status of a batch', () => {
  it('reads a series that is going on as pending (100), with the receipts of the steps already in a block', () => {
    expect(statusOf('sending', [mined(1), waiting, waiting], [receipt(1)])).toMatchObject({ status: 100 })
    expect(statusOf('stopping', [mined(1), stopped('not-mined'), skipped], [receipt(1)])).toMatchObject({ status: 100 })
    expect(statusOf('sending', [waiting, waiting])).toMatchObject({ status: 100, receipts: [] })
  })

  it('reads a series whose every step is in a block as confirmed (200), not atomic, with one receipt for each in the order of the steps and only the fields the EIP lists', () => {
    const answer = callsStatusOf('0xaa', record('done', [mined(1), mined(2), mined(3)]), [receipt(1), receipt(2), receipt(3)])
    expect(answer).toEqual({
      version: '2.0.0',
      id: '0xaa',
      chainId: '0x1',
      status: 200,
      atomic: false,
      receipts: [1, 2, 3].map((at) => ({
        logs: [{ address: TARGET, topics: [HASH(7)], data: '0xabcd' }],
        status: '0x1',
        blockHash: BLOCK(at),
        blockNumber: `0x${(100 + at).toString(16)}`,
        gasUsed: '0x5208',
        transactionHash: HASH(at)
      }))
    })
  })

  it('reads a series that stopped before anything was in a block as an offchain failure (400), and a stop after some steps as partial (600)', () => {
    for (const reason of ['refused', 'unanswered', 'not-mined', 'replaced', 'network-changed']) {
      expect(statusOf('failed', [stopped(reason), skipped, skipped]), reason).toMatchObject({ status: 400, receipts: [] })
    }
    expect(statusOf('cancelled', [skipped, skipped])).toMatchObject({ status: 400 })
    expect(statusOf('cancelled', [mined(1), skipped, skipped], [receipt(1)])).toMatchObject({ status: 600 })
    expect(statusOf('failed', [mined(1), mined(2), stopped('not-mined')], [receipt(1), receipt(2)])).toMatchObject({ status: 600 })
  })

  it('reads a step that reverted as 500 when nothing before it succeeded and 600 when something did, with the receipt of the reverted step, status 0x0', () => {
    const first = statusOf('failed', [reverted(1), skipped, skipped], [receipt(1, '0x0')])
    expect(first.status).toBe(500)
    expect(first.receipts).toEqual([expect.objectContaining({ status: '0x0', transactionHash: HASH(1) })])
    const later = statusOf('failed', [mined(1), reverted(2), skipped], [receipt(1), receipt(2, '0x0')])
    expect(later.status).toBe(600)
    expect((later.receipts as Array<{ status: string }>).map((entry) => entry.status)).toEqual(['0x1', '0x0'])
  })

  it('names the steps whose receipts it needs: those with a hash and a block, mined or reverted, never one that was only sent', () => {
    expect(includedSteps(record('sending', [mined(1), { state: 'sent', hash: HASH(2), block: null, cost: null, reason: null, check: null, error: null }, waiting]))).toEqual([{ at: 0, hash: HASH(1) }])
    expect(includedSteps(record('failed', [mined(1), reverted(2), skipped]))).toEqual([{ at: 0, hash: HASH(1) }, { at: 1, hash: HASH(2) }])
    expect(includedSteps(record('failed', [stopped('replaced'), skipped]))).toEqual([])
  })

  it('answers pending (100) while a node cannot show the receipt of a step the record says is in a block, and never fewer receipts under a final status', () => {
    const answer = callsStatusOf('0xaa', record('done', [mined(1), mined(2)]), [receipt(1), null]) as unknown as { status: number, receipts: unknown[] }
    expect(answer.status).toBe(100)
    expect(answer.receipts).toHaveLength(1)
    // A receipt for another transaction than the step's is not the step's.
    const wrong = callsStatusOf('0xaa', record('done', [mined(1)]), [receipt(2)]) as unknown as { status: number, receipts: unknown[] }
    expect(wrong).toMatchObject({ status: 100, receipts: [] })
  })

  it('refuses a record or a receipt it cannot read, with the internal error, so a malformed answer is never shown as a status', () => {
    for (const bad of [null, 'x', { state: 'done' }, { state: 'done', chainId: 1, steps: 'x' }, { state: 'later', chainId: 1, steps: [] }]) {
      expect(() => callsStatusOf('0xaa', bad, [])).toThrow(ProviderRpcError)
    }
    expect(() => callsStatusOf('0xaa', record('done', [mined(1)]), [])).toThrow(ProviderRpcError)
    expect(() => callsStatusOf('0xaa', record('done', [mined(1)]), [{ transactionHash: HASH(1) }])).toThrow(ProviderRpcError)
  })

  it('carries no signed byte and no field beyond the EIP\'s: the answer is the same keys for every state', () => {
    for (const state of ['sending', 'done', 'failed', 'cancelled']) {
      expect(Object.keys(statusOf(state, [waiting]) as object).sort()).toEqual(['atomic', 'chainId', 'id', 'receipts', 'status', 'version'])
    }
  })
})
