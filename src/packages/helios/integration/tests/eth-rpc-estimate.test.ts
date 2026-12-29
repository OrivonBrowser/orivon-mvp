// A page's `eth_estimateGas`: the light client's own estimate is the gas one run used, which a call into another contract needs more than, so the host answers with the least limit the
// call succeeds at, found by proven calls at one block (least-gas.ts), and gives the client's figure only when it cannot.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { answerEthRpc } from '../eth-rpc.js'
import type { EthRpcReply, EthSource } from '../eth-rpc.js'
import { ACCOUNT, CONTRACT, REVERTING_CALL, REVERT_DATA } from '../../../../../test/support/eth-rpc-fixture.ts'

afterEach(() => { vi.restoreAllMocks() })

const BARE = 36_104n
const LEAST = 36_223n
const SET_NAME = '0x3121db1c0000000000000000000000000c8b0442753e888b6261bc94a02cefed4c56b90c'
const hex = (value: bigint): string => `0x${value.toString(16)}`

interface Seen { readonly method: string, readonly params: readonly unknown[] }

/** A light client whose head moves with every read of it, whose estimate is `BARE` and whose calls succeed from `LEAST` gas. */
function world (overrides: { readonly call?: (params: readonly unknown[]) => unknown, readonly estimate?: unknown, readonly ahead?: boolean } = {}): { readonly source: EthSource, readonly seen: Seen[] } {
  const seen: Seen[] = []
  let head = 0x100n
  const source: EthSource = {
    provider: {
      request: async ({ method, params }) => {
        const list: readonly unknown[] = Array.isArray(params) ? params as readonly unknown[] : []
        seen.push({ method, params: list })
        if (method === 'eth_getBlockByNumber') { if (overrides.ahead === true) head += 1n; return { number: hex(head), hash: `0x${'ab'.repeat(32)}` } }
        if (method === 'eth_estimateGas') return overrides.estimate ?? hex(BARE)
        if (method === 'eth_call') {
          if (overrides.call !== undefined) return overrides.call(list)
          const gas = BigInt((list[0] as { gas?: string }).gas ?? '0x0')
          if (gas < LEAST) throw Object.assign(new Error('execution reverted'), { code: 3, data: '0x' })
          return '0x'
        }
        throw new Error(`${method} is not read here`)
      }
    },
    status: () => ({ state: 'synced', block: 0x100, at: Date.now() }),
    ccipRequest: async () => { throw new Error('no offchain lookup expected') },
    by: 'helios'
  }
  return { source, seen }
}

const estimate = async (source: EthSource, params: readonly unknown[], cancelled?: AbortSignal): Promise<EthRpcReply> =>
  await answerEthRpc({ kind: 'eth-rpc', method: 'eth_estimateGas', params }, source, cancelled)

const TX = { from: ACCOUNT, to: CONTRACT, data: SET_NAME }

describe('a page\'s eth_estimateGas', () => {
  it('gets the least limit the call succeeds at, which a full node gives, and not the gas one run used', async () => {
    const { source } = world()
    const reply = await estimate(source, [TX])
    expect(reply).toMatchObject({ ok: true, result: hex(36_467n), answeredBy: { provider: 'helios', proven: true, block: 0x100 } })
    expect(BigInt((reply as { result: string }).result)).toBeGreaterThanOrEqual(LEAST)
  })

  it('runs the estimate and every try at the one block, though the head moves between them, and says that block', async () => {
    const { source, seen } = world({ ahead: true })
    const reply = await estimate(source, [TX, 'latest'])
    const blocks = new Set(seen.filter((one) => one.method === 'eth_estimateGas' || one.method === 'eth_call').map((one) => one.params[1]))
    expect([...blocks]).toEqual(['0x101'])
    expect(reply).toMatchObject({ ok: true, answeredBy: { block: 0x101 } })
    expect(seen.filter((one) => one.method === 'eth_call').length).toBeGreaterThan(1)
  })

  it('runs at the block the page named, and tries the call with the gas of the try and every other field as the page gave it', async () => {
    const { source, seen } = world()
    await estimate(source, [{ ...TX, value: '0x1', maxFeePerGas: '0x5' }, '0x2a'])
    const calls = seen.filter((one) => one.method === 'eth_call')
    expect(calls.every((one) => one.params[1] === '0x2a')).toBe(true)
    expect(seen.find((one) => one.method === 'eth_estimateGas')?.params[1]).toBe('0x2a')
    const tried = calls.map((one) => one.params[0] as Record<string, unknown>)
    for (const one of tried) expect(one).toMatchObject({ from: ACCOUNT, to: CONTRACT, data: SET_NAME, value: '0x1', maxFeePerGas: '0x5' })
    expect(tried.slice(0, 2).map((one) => one['gas'])).toEqual([hex(BARE), hex((BARE + 2_300n) * 64n / 63n)])
  })

  it('keeps the page\'s own gas as the most the call may be given: a call that needs more is a revert', async () => {
    const { source } = world()
    expect(await estimate(source, [{ ...TX, gas: hex(LEAST + 100n) }])).toMatchObject({ ok: true })
    expect(await estimate(source, [{ ...TX, gas: hex(LEAST - 1n) }])).toMatchObject({ ok: false, failure: 'reverted' })
  })

  it('tries a call once, at the gas it used, and answers that when the call runs at it: a plain transfer is 21,000', async () => {
    const { source, seen } = world({ estimate: '0x5208', call: () => '0x' })
    expect(await estimate(source, [{ from: ACCOUNT, to: CONTRACT, value: '0x1' }])).toMatchObject({ ok: true, result: '0x5208' })
    expect(seen.filter((one) => one.method === 'eth_call').map((one) => (one.params[0] as { gas: string }).gas)).toEqual(['0x5208'])
  })

  it('answers a call that fails at every limit as reverted, with the revert\'s data', async () => {
    const { source } = world({ call: () => { throw Object.assign(new Error('execution reverted'), { code: 3, data: REVERT_DATA }) } })
    expect(await estimate(source, [{ to: CONTRACT, data: REVERTING_CALL }])).toEqual({ ok: false, failure: 'reverted', reason: 'the call reverted', data: REVERT_DATA })
  })

  it('answers a call that fails in the words Helios gives for a halt as reverted too', async () => {
    const { source } = world({ call: () => { throw new Error('execution reverted: execution halted') } })
    expect(await estimate(source, [TX])).toEqual({ ok: false, failure: 'reverted', reason: 'the call reverted' })
  })

  it('gives the light client\'s own estimate, and says so in the log once, when a try cannot be run', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source } = world({ call: () => { throw new Error('the servers did not answer') } })
    expect(await estimate(source, [TX])).toMatchObject({ ok: true, result: hex(BARE) })
    expect(logged).toHaveBeenCalledTimes(1)
    expect(String(logged.mock.calls[0]?.[0])).toMatch(/gas estimate.*the servers did not answer/)
  })

  it('starts no try for a call the shell cancelled, and says nothing of it', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { source, seen } = world()
    expect(await estimate(source, [TX], AbortSignal.abort())).toMatchObject({ ok: true, result: hex(BARE) })
    expect(seen.filter((one) => one.method === 'eth_call')).toEqual([])
    expect(logged).not.toHaveBeenCalled()
  })

  it('passes on an estimate that is not a quantity as the client gave it, without a search', async () => {
    const { source, seen } = world({ estimate: { weird: true } })
    expect(await estimate(source, [TX])).toMatchObject({ ok: true, result: { weird: true } })
    expect(seen.filter((one) => one.method === 'eth_call')).toEqual([])
  })

  it('takes an estimate the client gives as a bigint or a number', async () => {
    expect(await estimate(world({ estimate: 21_000n, call: () => '0x' }).source, [{ to: CONTRACT }])).toMatchObject({ ok: true, result: '0x5208' })
    expect(await estimate(world({ estimate: 21_000, call: () => '0x' }).source, [{ to: CONTRACT }])).toMatchObject({ ok: true, result: '0x5208' })
  })

  it('runs for a test node as for a light client, which answers in its place', async () => {
    const { source } = world()
    expect(await estimate({ ...source, by: 'fixture' }, [TX])).toMatchObject({ ok: true, result: hex(36_467n), answeredBy: { provider: 'fixture', proven: false } })
  })
})

describe('the block named beside a read at latest', () => {
  it('is the block the client was asked at, not the head its status last held', async () => {
    const asked: Array<readonly unknown[]> = []
    const source = {
      by: 'helios',
      status: () => ({ state: 'synced', block: 0x100, at: 1 }),
      provider: { request: async ({ method, params }: { method: string, params: readonly unknown[] }) => { if (method === 'eth_getBlockByNumber') return { number: '0x105' }; asked.push(params); return '0x01' } }
    } as unknown as Parameters<typeof answerEthRpc>[1]
    const address = `0x${'11'.repeat(20)}`
    for (const params of [[address], [address, 'latest']]) {
      expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getCode', params }, source)).toMatchObject({ answeredBy: { proven: true, block: 0x105 } })
    }
    expect(asked).toEqual([[address, '0x105'], [address, '0x105']])
    expect(await answerEthRpc({ kind: 'eth-rpc', method: 'eth_getBlockByNumber', params: ['latest', false] }, source)).toMatchObject({ answeredBy: { block: 0x105 } })
  })
})
