import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAcrossGateways } from '../fetch-passes.js'
import { GatewayPool, askGateway } from '../gateways.js'
import { MIN_HEDGE_DELAY_MS } from '../gateways.js'
import { Outrun } from '../race.js'

// A read from behind waits its turn at a gateway, so what the queue does to it must not be read as a slow or dead gateway.

const A = 'https://a.gateway'
const B = 'https://b.gateway'
const MAX_HEDGE_MS = 2_000

afterEach(() => { vi.useRealTimers() })

describe('hedging a read from behind', () => {
  /** A pool whose first gateway has answered quickly, and which gateways a read that never answers has asked after `ms`. */
  async function askedAfter (ms: number, claim: { behind: boolean }): Promise<string[]> {
    vi.useFakeTimers()
    const pool = new GatewayPool([A, B], 4)
    pool.note(A, { kind: 'ok', latencyMs: 10 })
    const asked: string[] = []
    const left = new AbortController()
    const read = fetchAcrossGateways('block x', { network: 'IPFS', pool, hedgeDelayMs: MAX_HEDGE_MS, claim }, async (gateway, signal) => {
      asked.push(gateway)
      return await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(signal.reason) }) })
    }, left.signal).catch(() => {})
    await vi.advanceTimersByTimeAsync(ms)
    const seen = [...asked]
    left.abort()
    await read
    return seen
  }

  it('waits the longest the pool would wait, however quick the gateway usually is', async () => {
    expect(await askedAfter(MAX_HEDGE_MS - 100, { behind: true })).toEqual([A])
    expect(await askedAfter(MAX_HEDGE_MS + 100, { behind: true })).toEqual([A, B])
  })

  it('hedges a read in front as soon as the gateway is slower than it usually is', async () => {
    expect(await askedAfter(MIN_HEDGE_DELAY_MS + 100, { behind: false })).toEqual([A, B])
  })
})

describe('an outrun request', () => {
  /** Two requests that are outrun `out` ms after they were sent, each after waiting for the gateway's one slot or not; whether the gateway then cools. */
  async function coolsAfter (out: number, queued: boolean): Promise<boolean> {
    let now = 1_000
    const pool = new GatewayPool([A], 1, () => now)
    for (let i = 0; i < 2; i++) {
      let free = (): void => {}
      const holder = queued ? pool.withSlot(A, async () => { await new Promise<void>((resolve) => { free = resolve }) }) : Promise.resolve()
      const loser = new AbortController()
      const asked = askGateway(pool, async (_url, init) => await new Promise<Response>((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(init.signal.reason as Error) }) }), A,
        { url: `${A}/ipfs/x`, accept: '*/*', timeoutMs: 30_000, maxBytes: 10 }, async () => 'unused', loser.signal)
      now += 10_000
      free()
      await holder
      await new Promise((resolve) => setTimeout(resolve, 0))
      now += out
      loser.abort(new Outrun('another source answered first'))
      await expect(asked).rejects.toMatchObject({ outcome: { kind: 'cancelled' } })
    }
    return pool.readyAt(A) > now
  }

  it('is not held against a gateway it was let out of the queue to a moment before', async () => {
    expect(await coolsAfter(MIN_HEDGE_DELAY_MS - 1, true)).toBe(false)
  })

  it('is held against a gateway that had a head start after the wait and sent nothing', async () => {
    expect(await coolsAfter(MIN_HEDGE_DELAY_MS, true)).toBe(true)
  })

  it('is held, as before, against a gateway it was sent to at once', async () => {
    expect(await coolsAfter(1, false)).toBe(true)
  })
})
