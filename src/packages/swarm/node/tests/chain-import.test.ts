import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CHAIN_CALL_TIMEOUT_MS } from '../../../../protocols/local-node/protocol.js'
import type { ChainAnswer, ChainResult } from '../../../../protocols/local-node/protocol.js'
import { MAX_CHAIN_BODY_CHARS } from '../../../../protocols/local-node/chain-limits.js'
import { createChainImport } from '../chain-import.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const request = (method: string, params: unknown[] = []): string => JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })

/** An answerer the test settles by hand, recording what it was asked and whether the call was stopped. */
function held (): { ask: ChainAnswer, asked: Array<{ fn: string, signal: AbortSignal }>, settle: (result: ChainResult) => void } {
  const asked: Array<{ fn: string, signal: AbortSignal }> = []
  let settle: (result: ChainResult) => void = () => {}
  const ask: ChainAnswer = async (fn, _args, signal) => {
    asked.push({ fn, signal })
    return await new Promise<ChainResult>((resolve) => { settle = resolve })
  }
  return { ask, asked, settle: (result) => { settle(result) } }
}

describe('the node\'s import of the chain', () => {
  it('answers the response of a request, and leaves no timer behind', async () => {
    const answer = createChainImport(async () => ({ ok: true, value: 45_000_000 }))
    const text = await answer(request('eth_blockNumber'))
    expect(JSON.parse(text)).toEqual({ jsonrpc: '2.0', id: 1, result: '0x2aea540' })
    expect(vi.getTimerCount()).toBe(0)
  })

  it('answers a JSON-RPC error, not a reason, for a request it cannot serve or a failure of the call', async () => {
    const answer = createChainImport(async () => ({ ok: false, failure: 'unavailable' }))
    expect(JSON.parse(await answer(request('eth_blockNumber'))).error.message).toMatch(/^unavailable:/)
    expect(JSON.parse(await answer(request('eth_gasPrice'))).error.code).toBe(-32601)
  })

  it('answers invalid to a request text over the bound, asks nothing of the chain, and starts no timer', async () => {
    const call = held()
    const answer = createChainImport(call.ask)
    const text = await answer(`{"jsonrpc":"2.0","id":1,"method":"eth_blockNumber","params":[],"pad":"${'x'.repeat(MAX_CHAIN_BODY_CHARS)}"}`)
    expect(JSON.parse(text)).toMatchObject({ error: { code: -32602, message: 'invalid: the call is not one the chain source accepts' } })
    expect(call.asked).toEqual([])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('answers a reason after the timeout, stops the call, and drops the answer that comes later', async () => {
    const call = held()
    const answer = createChainImport(call.ask)
    const pending = answer(request('eth_blockNumber'))
    const outcome = pending.then(() => 'answered', (error: unknown) => error as { message: string, payload: string })
    await vi.advanceTimersByTimeAsync(CHAIN_CALL_TIMEOUT_MS - 1)
    expect(call.asked[0]?.signal.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    const reason = await outcome
    expect(reason).toBeInstanceOf(Error)
    expect(reason).toMatchObject({ payload: `the chain source did not answer in ${String(CHAIN_CALL_TIMEOUT_MS / 1000)} seconds` })
    expect(call.asked[0]?.signal.aborted).toBe(true)
    call.settle({ ok: true, value: 1 })
    await vi.advanceTimersByTimeAsync(0)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('asks a transaction once, and says after a timeout that it may have been sent', async () => {
    const call = held()
    const answer = createChainImport(call.ask, 1_000)
    const outcome = answer(request('eth_sendRawTransaction', ['0x02f8'])).then(() => 'answered', (error: unknown) => error as { payload: string })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await outcome).toMatchObject({ payload: 'the chain source did not answer in 1 seconds; the transaction may have been sent' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(call.asked.map((entry) => entry.fn)).toEqual(['sendRawTransaction'])
  })

  it('lets the next call be made after one timed out', async () => {
    let first = true
    const answer = createChainImport(async () => await (first ? (first = false, new Promise<ChainResult>(() => {})) : Promise.resolve<ChainResult>({ ok: true, value: 5 })), 1_000)
    const timedOut = answer(request('eth_blockNumber')).then(() => 'answered', () => 'reason')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(await timedOut).toBe('reason')
    expect(JSON.parse(await answer(request('eth_blockNumber'))).result).toBe('0x5')
  })

  it('throws a value with a payload, which the component glue lowers as the function\'s error and not as a trap', async () => {
    const call = held()
    const outcome = createChainImport(call.ask, 10)(request('eth_blockNumber')).catch((error: unknown) => error)
    await vi.advanceTimersByTimeAsync(10)
    const error = await outcome as Error & { payload?: unknown }
    expect(Object.hasOwn(error, 'payload')).toBe(true)
    expect(typeof error.payload).toBe('string')
  })
})
