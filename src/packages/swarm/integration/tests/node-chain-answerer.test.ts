import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ChainResult } from '../../../../protocols/local-node/protocol.js'
import { MAX_OPEN_CHAIN_CALLS, NODE_CHAIN_PRINCIPAL, createNodeChainAnswerer } from '../node-chain-answerer.js'
import type { NodeChainDeps } from '../node-chain-answerer.js'
import type { BroadcastGate } from '../node-broadcast-gate.js'

interface Asked { readonly principal: string, readonly code: string, readonly fn: string, readonly args: readonly unknown[], readonly signal: AbortSignal, readonly background: boolean | undefined, settle: (value: unknown) => void, fail: (error: unknown) => void }

function setup (overrides: Partial<NodeChainDeps> = {}, hasRouter = true) {
  const asked: Asked[] = []
  const router = {
    callInternal: async (principal: string, code: string, fn: string, args: readonly unknown[], options: { signal?: AbortSignal, background?: true }) => await new Promise<unknown>((resolve, reject) => {
      asked.push({ principal, code, fn, args, signal: options.signal as AbortSignal, background: options.background, settle: resolve, fail: reject })
    })
  }
  const answerer = createNodeChainAnswerer({
    router: () => hasRouter ? router as unknown as ReturnType<NodeChainDeps['router']> : undefined,
    code: 'GNOSIS_NET_0_1',
    functions: new Set(['chainId', 'blockNumber', 'sendRawTransaction']),
    broadcast: { check: () => ({ allowed: true }), counts: () => ({ allowed: 0, refused: {} as never }) },
    ...overrides
  })
  const replies: ChainResult[] = []
  const reply = (result: ChainResult): void => { replies.push(result) }
  return { asked, answerer, replies, reply }
}

const flush = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

afterEach(() => { vi.useRealTimers() })

describe('answering a node\'s call for the chain', () => {
  it('makes the call as the browser itself, on the code it was given, for work no tab asked for, and hands back what the router answered', async () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    expect(t.asked).toHaveLength(1)
    expect(t.asked[0]).toMatchObject({ principal: NODE_CHAIN_PRINCIPAL, code: 'GNOSIS_NET_0_1', fn: 'blockNumber', args: [], background: true })
    t.asked[0]?.settle('0x10')
    await flush()
    expect(t.replies).toEqual([{ ok: true, value: '0x10' }])
  })

  it('waits on the timers of a page, which are numbers with no unref', async () => {
    const t = setup()
    const timers = vi.spyOn(globalThis, 'setTimeout').mockImplementation((() => 7) as unknown as typeof setTimeout)
    try {
      t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    } finally {
      timers.mockRestore()
    }
    expect(t.asked).toHaveLength(1)
  })

  it('counts a call main dropped for its size under its function, and as other when the function is not one it serves', () => {
    const t = setup()
    t.answerer.dropped('chainId')
    t.answerer.dropped('chainId')
    t.answerer.dropped('getStorageAt')
    t.answerer.dropped('x'.repeat(1_000))
    expect(t.answerer.counts()).toEqual({ chainId: { oversized: 2 }, other: { oversized: 2 } })
    expect(t.asked).toEqual([])
    expect(t.replies).toEqual([])
  })

  it('refuses a function it was not told to serve without asking the router', () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'getStorageAt', args: [] }, t.reply)
    expect(t.replies).toEqual([{ ok: false, failure: 'invalid' }])
    expect(t.asked).toEqual([])
  })

  it('answers unavailable while the standards do not exist, and when the router has no provider for the code', async () => {
    const none = setup({}, false)
    none.answerer.answer({ id: 1, fn: 'chainId', args: [] }, none.reply)
    expect(none.replies).toEqual([{ ok: false, failure: 'unavailable' }])
    const t = setup()
    t.answerer.answer({ id: 2, fn: 'chainId', args: [] }, t.reply)
    t.asked[0]?.fail(Object.assign(new Error('no provider'), { code: 'unavailable' }))
    await flush()
    expect(t.replies).toEqual([{ ok: false, failure: 'unavailable' }])
  })

  it('carries the router\'s error codes it knows, and reads any other failure as unavailable', async () => {
    const t = setup()
    for (const code of ['denied', 'limit', 'timeout', 'invalid', 'something-else']) {
      t.answerer.answer({ id: 1, fn: 'chainId', args: [] }, t.reply)
      t.asked.at(-1)?.fail(Object.assign(new Error('x'), { code }))
    }
    t.answerer.answer({ id: 2, fn: 'chainId', args: [] }, t.reply)
    t.asked.at(-1)?.fail('not even an error')
    await flush()
    expect(t.replies).toEqual([
      { ok: false, failure: 'denied' },
      { ok: false, failure: 'limit' },
      { ok: false, failure: 'timeout' },
      { ok: false, failure: 'invalid' },
      { ok: false, failure: 'unavailable' },
      { ok: false, failure: 'unavailable' }
    ])
  })

  it('refuses a ninth call while eight are open, and serves again when one ends', async () => {
    const t = setup()
    for (let id = 0; id < MAX_OPEN_CHAIN_CALLS; id += 1) t.answerer.answer({ id, fn: 'blockNumber', args: [] }, t.reply)
    t.answerer.answer({ id: 99, fn: 'blockNumber', args: [] }, t.reply)
    expect(t.replies).toEqual([{ ok: false, failure: 'limit' }])
    expect(t.asked).toHaveLength(MAX_OPEN_CHAIN_CALLS)
    t.asked[0]?.settle('0x1')
    await flush()
    t.answerer.answer({ id: 100, fn: 'blockNumber', args: [] }, t.reply)
    expect(t.asked).toHaveLength(MAX_OPEN_CHAIN_CALLS + 1)
  })

  it('stops a call that takes too long, answers a timeout, and drops the answer that comes late', async () => {
    vi.useFakeTimers()
    const t = setup({ timeoutMs: 20_000 })
    t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    await vi.advanceTimersByTimeAsync(19_999)
    expect(t.replies).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(t.replies).toEqual([{ ok: false, failure: 'timeout' }])
    expect(t.asked[0]?.signal.aborted).toBe(true)
    t.asked[0]?.settle('0x1')
    await vi.advanceTimersByTimeAsync(0)
    expect(t.replies).toHaveLength(1)
  })

  it('makes a transaction\'s call once: it asks the router a single time however it ends', async () => {
    vi.useFakeTimers()
    const t = setup({ timeoutMs: 1_000 })
    t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: ['0xf86c'] }, t.reply)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(t.replies).toEqual([{ ok: false, failure: 'timeout' }])
    expect(t.asked.filter((call) => call.fn === 'sendRawTransaction')).toHaveLength(1)
  })

  it('stops every call in flight when the process is gone and replies to none of them', async () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    t.answerer.answer({ id: 2, fn: 'chainId', args: [] }, t.reply)
    t.answerer.stop()
    expect(t.asked.every((call) => call.signal.aborted)).toBe(true)
    t.asked[0]?.settle('0x1')
    t.asked[1]?.fail(Object.assign(new Error('aborted'), { code: 'closed' }))
    await flush()
    expect(t.replies).toEqual([])
    t.answerer.answer({ id: 3, fn: 'chainId', args: [] }, t.reply)
    expect(t.asked).toHaveLength(3)
  })

  it('counts the calls it answered by function and outcome, and puts a function it does not serve under other', async () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    t.answerer.answer({ id: 2, fn: 'blockNumber', args: [] }, t.reply)
    t.answerer.answer({ id: 3, fn: 'chainId', args: [] }, t.reply)
    t.answerer.answer({ id: 4, fn: 'getStorageAt-with-a-name-the-node-chose', args: [] }, t.reply)
    t.asked[0]?.settle('0x10')
    t.asked[1]?.fail(Object.assign(new Error('x'), { code: 'timeout' }))
    t.asked[2]?.fail(new Error('plain'))
    await flush()
    expect(t.answerer.counts()).toEqual({
      blockNumber: { ok: 1, timeout: 1 },
      chainId: { unavailable: 1 },
      other: { invalid: 1 }
    })
  })

  it('carries no argument, address or value in what it counts', async () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: ['0xf86c0a85deadbeef'] }, t.reply)
    t.asked[0]?.settle('0xabc123')
    await flush()
    expect(JSON.stringify(t.answerer.counts())).not.toMatch(/deadbeef|abc123/)
  })

  it('does not count a call that the process\'s end stopped', async () => {
    const t = setup()
    t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
    t.answerer.stop()
    t.asked[0]?.settle('0x1')
    await flush()
    expect(t.answerer.counts()).toEqual({})
  })

  describe('the broadcast gate', () => {
    const gateOf = (allowed: boolean): { gate: BroadcastGate, seen: unknown[] } => {
      const seen: unknown[] = []
      return { seen, gate: { check: (raw) => { seen.push(raw); return allowed ? { allowed: true } : { allowed: false, reason: 'other-contract' } }, counts: () => ({ allowed: 0, refused: {} as never }) } }
    }

    it('answers denied to a transaction it refuses, and never asks the router', () => {
      const { gate, seen } = gateOf(false)
      const t = setup({ broadcast: gate })
      const raw = Uint8Array.of(1, 2, 3)
      t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: [raw] }, t.reply)
      expect(t.replies).toEqual([{ ok: false, failure: 'denied' }])
      expect(t.asked).toEqual([])
      expect(seen).toEqual([raw])
      expect(t.answerer.counts()).toEqual({ sendRawTransaction: { denied: 1 } })
    })

    it('sends a transaction it passes to the router once, as the browser, with the bytes it was given', async () => {
      const { gate, seen } = gateOf(true)
      const t = setup({ broadcast: gate })
      const raw = Uint8Array.of(4, 5, 6)
      t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: [raw] }, t.reply)
      expect(t.asked).toHaveLength(1)
      expect(t.asked[0]).toMatchObject({ fn: 'sendRawTransaction', args: [raw], principal: NODE_CHAIN_PRINCIPAL })
      t.asked[0]?.settle('0xhash')
      await flush()
      expect(t.replies).toEqual([{ ok: true, value: '0xhash' }])
      expect(seen).toEqual([raw])
    })

    it('decides on nothing when the call carries no transaction or several', () => {
      const { gate, seen } = gateOf(false)
      const t = setup({ broadcast: gate })
      t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: [] }, t.reply)
      t.answerer.answer({ id: 2, fn: 'sendRawTransaction', args: [Uint8Array.of(1), Uint8Array.of(2)] }, t.reply)
      expect(seen).toEqual([undefined, undefined])
      expect(t.replies).toEqual([{ ok: false, failure: 'denied' }, { ok: false, failure: 'denied' }])
    })

    it('asks the gate about no call but the one that sends a transaction', () => {
      const { gate, seen } = gateOf(false)
      const t = setup({ broadcast: gate })
      t.answerer.answer({ id: 1, fn: 'blockNumber', args: [] }, t.reply)
      expect(seen).toEqual([])
      expect(t.asked).toHaveLength(1)
    })

    it('does not use up a step of a purchase on a call the router would not take', () => {
      const { gate, seen } = gateOf(true)
      const t = setup({ broadcast: gate }, false)
      t.answerer.answer({ id: 1, fn: 'sendRawTransaction', args: [Uint8Array.of(1)] }, t.reply)
      expect(t.replies).toEqual([{ ok: false, failure: 'unavailable' }])
      expect(seen).toEqual([])
    })
  })
})
