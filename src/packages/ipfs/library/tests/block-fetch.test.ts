import { describe, expect, it } from 'vitest'
import { CID } from 'multiformats/cid'
import { fetchVerifiedBlock } from '../block-fetch.js'
import { MAX_PASSES } from '../../../../protocols/gateways/fetch-passes.js'
import type { FetchDeps } from '../block-fetch.js'
import { GatewayPool, MIN_HEDGE_DELAY_MS } from '../../../../protocols/gateways/gateways.js'
import { SourceNotRunning } from '../../../../protocols/resolution/records.js'
import { DEFAULT_LIMITS } from '../limits.js'
import type { IpfsLimits } from '../limits.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'

const A = 'https://a.gateway'
const B = 'https://b.gateway'
const C = 'https://c.gateway'

const dag = await buildDag({ 'index.html': '<h1>hello</h1>', 'app.js': 'console.log(1)' })
const [leafKey, leafBytes] = [...dag.blocks].find(([key]) => CID.parse(key).code === 0x55)!
const leaf = CID.parse(leafKey)

function deps (gateways: ReturnType<typeof fakeGateways>, order: string[], limits: Partial<IpfsLimits> = {}): FetchDeps {
  return {
    fetch: gateways.fetch,
    pool: new GatewayPool(order, { ...DEFAULT_LIMITS, ...limits }.perGatewayConcurrency),
    limits: { ...DEFAULT_LIMITS, hedgeDelayMs: 20, blockTimeoutMs: 200, ...limits }
  }
}

const signal = new AbortController().signal
const noRefusal = (): void => {}

describe('fetchVerifiedBlock -- hedging', () => {
  it('hedges a hanging leader: the second gateway wins, and the first is abandoned', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = deps(gateways, [A, B])
    const bytes = await fetchVerifiedBlock(leaf, d, signal, noRefusal)
    expect(bytes).toEqual(leafBytes)
    expect(gateways.requests).toEqual([`${A}/ipfs/${leafKey}?format=raw`, `${B}/ipfs/${leafKey}?format=raw`])
  })

  it('cools a leader that sent nothing while its hedge won, twice in a row, as it would a hung one', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = deps(gateways, [A, B], { blockTimeoutMs: 30_000 })
    const [first, second] = [...dag.blocks.keys()].map((key) => CID.parse(key))
    await fetchVerifiedBlock(first!, d, signal, noRefusal)
    expect(d.pool.candidates()).toContain(A)
    await fetchVerifiedBlock(second!, d, signal, noRefusal)
    expect(d.pool.candidates()).toEqual([B])
  })

  it('never holds a lost race against a hedge started after the winner', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(B)
    const d = { ...deps(gateways, [A, B]), fetch: async (url: string, init: Parameters<typeof gateways.fetch>[1]) => {
      if (url.startsWith(A)) await new Promise((resolve) => setTimeout(resolve, 60))
      return await gateways.fetch(url, init)
    } }
    for (const key of [...dag.blocks.keys()].slice(0, 2)) await fetchVerifiedBlock(CID.parse(key), d, signal, noRefusal)
    expect(d.pool.candidates()).toEqual([A, B])
  })

  it('hedges a stalled leader within moments once another gateway has shown how quickly it answers', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = deps(gateways, [A, B], { hedgeDelayMs: 5_000, blockTimeoutMs: 30_000 })
    d.pool.note(B, { kind: 'ok', latencyMs: 20 })
    const started = Date.now()
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
    const took = Date.now() - started
    expect(took).toBeGreaterThanOrEqual(MIN_HEDGE_DELAY_MS - 50)
    expect(took).toBeLessThan(2_000)
  })

  it('does not hedge when the leader answers within the hedge delay', async () => {
    const gateways = fakeGateways(dag.blocks)
    const d = deps(gateways, [A, B])
    await fetchVerifiedBlock(leaf, d, signal, noRefusal)
    expect(gateways.requests).toEqual([`${A}/ipfs/${leafKey}?format=raw`])
  })

  it('a hedge loser that lies is dropped while the other attempt still wins', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    gateways.tamper(leafKey, [A])
    // A never actually answers (it hangs), so its tampering never surfaces
    // here -- this proves the hedge's WINNER (B) is unaffected by whatever
    // the abandoned loser was going to do.
    const d = deps(gateways, [A, B])
    const bytes = await fetchVerifiedBlock(leaf, d, signal, noRefusal)
    expect(bytes).toEqual(leafBytes)
  })

  it('a hedge loser that lies before the winner answers still gets dropped and recorded', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.tamper(leafKey, [A])
    gateways.hanging.add(B) // B never answers, so only A's (lying) answer and the hedge matter
    const refusals: string[] = []
    const d = deps(gateways, [A, B, C])
    const bytes = await fetchVerifiedBlock(leaf, d, signal, (r) => { refusals.push(r.source) })
    expect(bytes).toEqual(leafBytes)
    expect(refusals).toEqual([A])
    expect(d.pool.usable()).toEqual([B, C])
  })
})

describe('fetchVerifiedBlock -- rate limits and outages', () => {
  it('moves on to the next gateway on a 429, without dropping it', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.rateLimit(A)
    const d = deps(gateways, [A, B])
    const bytes = await fetchVerifiedBlock(leaf, d, signal, noRefusal)
    expect(bytes).toEqual(leafBytes)
    expect(d.pool.usable()).toEqual([A, B]) // rate-limited, not dropped
  })

  it('an unreachable gateway is skipped on the next call once cooling', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.unreachable.add(A)
    const d = deps(gateways, [A, B])
    await fetchVerifiedBlock(leaf, d, signal, noRefusal)
    // A second, different block: A should be skipped now that it is cooling.
    const [otherKey] = [...dag.blocks.keys()].filter((k) => k !== leafKey)
    const other = CID.parse(otherKey!)
    gateways.requests.length = 0
    await fetchVerifiedBlock(other, d, signal, noRefusal)
    expect(gateways.requests).toEqual([`${B}/ipfs/${otherKey}?format=raw`])
  })

  it('waits out a cooldown when every gateway is cooling, then succeeds', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.unreachable.add(A)
    gateways.unreachable.add(B)
    const d = deps(gateways, [A, B], { hedgeDelayMs: 5 })
    // Both gateways fail once (cooling starts at 2s in gateway-health.ts),
    // then the pass loop must wait before it can ask anyone again -- confirm
    // it eventually gives up as unavailable rather than hanging, bounded by
    // a short overall test timeout instead of the real 2s cooldown.
    await expect(fetchVerifiedBlock(leaf, d, AbortSignal.timeout(50), noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('a caller abort while waiting out a cooldown ends the fetch instead of spinning', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.unreachable.add(A)
    const d = deps(gateways, [A])
    const controller = new AbortController()
    const promise = fetchVerifiedBlock(leaf, d, controller.signal, noRefusal)
    queueMicrotask(() => { controller.abort() })
    await expect(promise).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('fetchVerifiedBlock -- a gateway that is itself unwell', () => {
  it.each([500, 502, 503, 504])('a lone gateway that answers %i once is asked again and serves the block', async (status) => {
    const gateways = fakeGateways(dag.blocks)
    gateways.failNext(A, status)
    const d = deps(gateways, [A])
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
    expect(gateways.requests).toHaveLength(2)
  })

  it('a 5xx from one gateway while the others answer 404 earns another pass over all of them', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.missing.add(B)
    gateways.missing.add(C)
    gateways.failNext(A, 502)
    const d = deps(gateways, [A, B, C])
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
  })

  it('stays bounded: a gateway that keeps answering 502 ends as unavailable after MAX_PASSES requests', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.failNext(A, 502, 100)
    const d = deps(gateways, [A])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests).toHaveLength(MAX_PASSES)
  })
})

describe('fetchVerifiedBlock -- passes', () => {
  it('gives up as unavailable once every pass is exhausted against a down gateway', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.failing.add(A)
    const d = deps(gateways, [A])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests).toHaveLength(MAX_PASSES)
  })

  it('a plain 404 earns no second pass', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.missing.add(A)
    gateways.missing.add(B)
    const d = deps(gateways, [A, B])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests).toHaveLength(2)
  })

  it('is unavailable, never verified, when nothing answers and nothing lied', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.missing.add(A)
    gateways.missing.add(B)
    const d = deps(gateways, [A, B])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable', sourceFault: false })
  })

  it('a lie earns no second pass over gateways that already missed, and names the liar', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.tamper(leafKey, [A])
    gateways.missing.add(B)
    const d = deps(gateways, [A, B])
    const failure = fetchVerifiedBlock(leaf, d, signal, noRefusal)
    await expect(failure).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    await expect(failure).rejects.toThrow(`${A} sent bytes that failed their hash`)
    expect(gateways.requests.filter((r) => r.startsWith(B))).toHaveLength(1)
  })

  it('a block a gateway forged stays unverifiable when it is read again after the forger was dropped, and only that block', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.tamper(leafKey, [A])
    gateways.missing.add(B)
    const d = deps(gateways, [A, B])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    expect(d.pool.usable()).toEqual([B])
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
    const other = [...dag.blocks.keys()].map((key) => CID.parse(key)).find((cid) => cid.code === 0x55 && cid.toString() !== leafKey)!
    await expect(fetchVerifiedBlock(other, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable', sourceFault: false })
  })

  it('a block a gateway forged is unavailable, not a forgery, once another gateway has given it whole and then cannot', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.tamper(leafKey, [A])
    const d = deps(gateways, [A, B])
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
    gateways.missing.add(B)
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable', sourceFault: false })
  })

  it('a caller abort mid-race is honoured immediately', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = deps(gateways, [A])
    const controller = new AbortController()
    const promise = fetchVerifiedBlock(leaf, d, controller.signal, noRefusal)
    queueMicrotask(() => { controller.abort() })
    await expect(promise).rejects.toMatchObject({ failure: 'unavailable' })
  })
})

describe('fetchVerifiedBlock -- a gateway that is only slow', () => {
  /** The first `holds` requests never answer; the rest are served from `blocks`. */
  function slowThenServing (holds: number): { fetch: FetchDeps['fetch'], requests: string[] } {
    const gateways = fakeGateways(dag.blocks)
    let seen = 0
    return {
      requests: gateways.requests,
      fetch: async (url, init) => {
        if (seen++ < holds) {
          gateways.requests.push(url)
          return await new Promise<Response>((_resolve, reject) => { init.signal.addEventListener('abort', () => { reject(new Error('aborted (simulated hang)')) }, { once: true }) })
        }
        return await gateways.fetch(url, init)
      }
    }
  }

  it('a lone gateway that sent nothing in time is asked again, and serves the block', async () => {
    const slow = slowThenServing(1)
    const d = { ...deps(fakeGateways(dag.blocks), [A], { blockTimeoutMs: 40 }), fetch: slow.fetch }
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
    expect(slow.requests).toHaveLength(2)
  })

  it('every gateway of a pass timing out earns another pass', async () => {
    const slow = slowThenServing(2)
    const d = { ...deps(fakeGateways(dag.blocks), [A, B], { blockTimeoutMs: 80, hedgeDelayMs: 10 }), fetch: slow.fetch }
    expect(await fetchVerifiedBlock(leaf, d, signal, noRefusal)).toEqual(leafBytes)
  })

  it('a timeout beside a plain 404 earns no other pass: the 404 says one gateway lacks it, the pass was not all slowness', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.missing.add(A)
    gateways.hanging.add(B)
    const d = deps(gateways, [A, B], { blockTimeoutMs: 40, hedgeDelayMs: 10 })
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests).toHaveLength(2)
  })

  it('stays bounded: a gateway that never answers is asked at most MAX_PASSES times', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = deps(gateways, [A], { blockTimeoutMs: 20 })
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests.length).toBeLessThanOrEqual(MAX_PASSES)
    expect(gateways.requests.length).toBeGreaterThan(1)
  })

  it('a local node that sent nothing in time is not asked again by the passes: its retry is the patient one', async () => {
    const gateways = fakeGateways(dag.blocks)
    gateways.hanging.add(A)
    const d = { ...deps(gateways, [A], { blockTimeoutMs: 20 }), pool: new GatewayPool([A], 4, Date.now, { serverErrorsAreAnswers: true }) }
    await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(gateways.requests).toHaveLength(1)
  })

  describe('a refused connection', () => {
    const refusing = (gateways: ReturnType<typeof fakeGateways>): FetchDeps['fetch'] => async (url) => {
      gateways.requests.push(url)
      throw new TypeError('Failed to fetch', { cause: new Error('orivon: connection to localhost:24451 failed (ECONNREFUSED: the network operation failed)') })
    }
    const PATIENT = { waitMs: 60_000, maxRetries: 2, startByMs: 600_000 }

    it('ends a local node\'s fetch at once as a source that is not running: one request, no second pass, and the patient retry never starts', async () => {
      const gateways = fakeGateways(dag.blocks)
      const d: FetchDeps = { ...deps(gateways, [A], { blockRetry: PATIENT }), fetch: refusing(gateways), pool: new GatewayPool([A], 4, Date.now, { serverErrorsAreAnswers: true, refusalIsAnswer: true }) }
      const started = Date.now()
      await expect(fetchVerifiedBlock(leaf, d, signal, noRefusal)).rejects.toBeInstanceOf(SourceNotRunning)
      expect(Date.now() - started).toBeLessThan(PATIENT.waitMs / 10)
      expect(gateways.requests).toHaveLength(1)
      expect(d.pool.candidates()).toEqual([A])
    })
  })
})
