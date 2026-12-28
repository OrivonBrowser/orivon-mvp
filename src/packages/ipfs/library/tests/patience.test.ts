// A gatherer waits for a block's first byte as long as it was written to, and a read that is given more time (a call on a route slower than a direct connection) lengthens that wait for itself alone:
// it never shortens it, and it changes nothing for a read that is not given more.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import type { MountedSite } from '../../../../protocols/resolution/providers.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { createIpfsGatherer } from '../gatherer.js'
import { DEFAULT_LIMITS, lengthened } from '../limits.js'
import { memorySequenceStore } from '../ipns.js'
import { buildDag, fakeGateways } from './dag.test-helpers.js'
import { ipfsContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const GATEWAY = 'https://a.gateway'
const dag = await buildDag({ 'index.html': '<h1>site</h1>' })
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(dag.root.toString()), provenance: { via: 'address' } }

/** A gateway that holds every answer back for `heldMs` before it gives it. */
function held (heldMs: number): Fetch {
  const gateway = fakeGateways(dag.blocks)
  return async (url, init) => {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(resolve, heldMs)
      init.signal.addEventListener('abort', () => { clearTimeout(timer); reject(new Error('aborted')) }, { once: true })
    })
    return await gateway.fetch(url, init)
  }
}

const text = async (site: Pick<MountedSite, 'open'>): Promise<string> => {
  let out = ''
  for await (const chunk of (await site.open('/index.html')).body) out += new TextDecoder().decode(chunk)
  return out
}

/** How a promise ended once `ms` of fake time have passed: its value, or the words of what it failed with. */
async function after<T> (promise: Promise<T>, ms: number): Promise<{ readonly value: T } | { readonly failed: string }> {
  const ended = promise.then((value) => ({ value }), (error: Error) => ({ failed: error.message }))
  await vi.advanceTimersByTimeAsync(ms)
  return await ended
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the wait for a block\'s first byte', () => {
  const gatherer = (fetch: Fetch): ReturnType<typeof createIpfsGatherer> => createIpfsGatherer({ fetch, gateways: [GATEWAY], resolveTxt: async () => [], ipnsSequences: memorySequenceStore() })

  it('is 30 s for a read that asks nothing more, so a block held back for 40 s is not waited for', async () => {
    const site = await gatherer(held(40_000)).mount('site.eth', [record])
    expect(await after(text(site), 100_000)).toMatchObject({ failed: expect.any(String) })
  })

  it('is the time a read is given when that is longer, so the same block held back for 40 s is waited for', async () => {
    const site = await gatherer(held(40_000)).mount('site.eth', [record])
    expect(await after(text(site.within(60_000)), 100_000)).toEqual({ value: '<h1>site</h1>' })
  })

  it('is the time a mount is given, for the mount and for the reads of the site it makes', async () => {
    const site = await gatherer(held(40_000)).mount('site.eth', [record], undefined, undefined, { patienceMs: 60_000 })
    expect(await after(text(site), 100_000)).toEqual({ value: '<h1>site</h1>' })
  })

  it('never goes below the gatherer\'s own, so a read with little time left waits as long as it always did', async () => {
    const site = await gatherer(held(20_000)).mount('site.eth', [record])
    expect(await after(text(site.within(5_000)), 100_000)).toEqual({ value: '<h1>site</h1>' })
  })
})

describe('lengthened', () => {
  it('is the limits themselves when nothing is asked, or less than they wait', () => {
    expect(lengthened(DEFAULT_LIMITS, undefined)).toBe(DEFAULT_LIMITS)
    expect(lengthened(DEFAULT_LIMITS, DEFAULT_LIMITS.blockTimeoutMs)).toBe(DEFAULT_LIMITS)
    expect(lengthened(DEFAULT_LIMITS, 5_000)).toBe(DEFAULT_LIMITS)
  })

  it('lengthens the wait for a block, and for a record when that has one of its own', () => {
    expect(lengthened(DEFAULT_LIMITS, 60_000)).toEqual({ ...DEFAULT_LIMITS, blockTimeoutMs: 60_000 })
    expect(lengthened({ ...DEFAULT_LIMITS, recordTimeoutMs: 15_000 }, 60_000)).toEqual({ ...DEFAULT_LIMITS, blockTimeoutMs: 60_000, recordTimeoutMs: 60_000 })
    expect(lengthened({ ...DEFAULT_LIMITS, recordTimeoutMs: 45_000 }, 40_000)).toEqual({ ...DEFAULT_LIMITS, blockTimeoutMs: 40_000, recordTimeoutMs: 45_000 })
  })
})
