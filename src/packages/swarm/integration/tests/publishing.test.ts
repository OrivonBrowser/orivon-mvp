import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { NodeApi } from '../../publisher/node-api.js'
import { useErrorMakers } from '../../publisher/words.js'
import { FEEDS_NOT_HERE, createPublishing } from '../publishing.js'
import type { PublishingDeps } from '../publishing.js'

useErrorMakers({ refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }), unavailable: (words) => Object.assign(new Error(words), { code: 'unavailable' }) })

const REFERENCE = 'cd'.repeat(32)
const context = (ms = 15_000): IntegrationCallContext => ({ depth: 1, deadlineAt: Date.now() + ms, signal: new AbortController().signal } as unknown as IntegrationCallContext)
const BATCH = { batchId: 'ab'.repeat(32), usable: true, propagating: false, exists: true, depth: 22, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * 86_400 }

function publishing (over: { stamps?: NodeApi['stamps'], ensure?: () => Promise<unknown>, chosen?: PublishingDeps['chosen'] } = {}): ReturnType<typeof createPublishing> {
  const node = { stamps: over.stamps ?? (async () => ({ ok: true, stamps: [BATCH] })) } as unknown as NodeApi
  return createPublishing({ staging: {} as PublishingDeps['staging'], flow: {} as PublishingDeps['flow'], node, ...(over.chosen === undefined ? {} : { chosen: over.chosen }), ensure: over.ensure ?? (async () => {}), touch: () => {}, now: Date.now })
}

describe('the feeds of SWARM_0_4 while the page answers none', () => {
  it('refuses a label or a reference that is no label or reference before it says feeds are not answered', async () => {
    const page = publishing()
    await expect(page.feedCreate(context(), 'not a label!')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedCreate(context(), 7)).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(), 'not a label!', REFERENCE)).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(), 'site', 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(), 'site', REFERENCE.toUpperCase())).rejects.toMatchObject({ code: 'invalid' })
  })

  it('says in words that feeds are not answered for a label and a reference that are fine', async () => {
    const page = publishing()
    await expect(page.feedCreate(context(), 'site.main')).rejects.toMatchObject({ code: 'unavailable', message: FEEDS_NOT_HERE })
    await expect(page.feedUpdate(context(), 'site.main', REFERENCE)).rejects.toMatchObject({ code: 'unavailable', message: FEEDS_NOT_HERE })
  })
})

describe('the batches the node lists', () => {
  it('lists what the node holds, as the state, the room, the part used and the time left, with no batch number', async () => {
    const listed = await publishing().batches(context())
    expect(listed).toEqual([{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: 30 * 86_400 }])
    expect(JSON.stringify(listed)).not.toContain(BATCH.batchId)
  })

  it('answers none, and not a refusal, when the node cannot start, cannot be asked or says nothing it can read', async () => {
    expect(await publishing({ ensure: async () => { throw new Error('the node could not start') } }).batches(context())).toEqual([])
    expect(await publishing({ stamps: async () => ({ ok: false }) }).batches(context())).toEqual([])
    expect(await publishing({ stamps: async () => { throw new Error('closed') } }).batches(context())).toEqual([])
  })

  it('answers none when the node has not answered by the time the call must be answered', async () => {
    vi.useFakeTimers()
    try {
      const waiting = publishing({ ensure: async () => await new Promise(() => {}) }).batches(context(15_000))
      await vi.advanceTimersByTimeAsync(10_001)
      expect(await waiting).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the batches follow the node the person chose', () => {
  const OWN_BATCH = { ...BATCH, batchId: 'ef'.repeat(32), utilization: 1, ttlSeconds: 7 * 86_400 }
  const own = (stamps: NodeApi['stamps']): PublishingDeps['chosen'] => () => ({ kind: 'own', handle: { kind: 'own', node: { stamps } as unknown as NodeApi, ready: async () => undefined } })

  it('lists the stamps of the node of their own, and neither wakes nor asks the browser\'s node', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const ensure = vi.fn(async () => {})
    const page = publishing({ stamps: browser, ensure, chosen: own(async () => ({ ok: true, stamps: [OWN_BATCH] })) })
    const listed = await page.batches(context()) as Array<{ secondsLeft: number }>
    expect(listed).toHaveLength(1)
    expect(listed[0]?.secondsLeft).toBe(7 * 86_400)
    expect(ensure).not.toHaveBeenCalled()
    expect(browser).not.toHaveBeenCalled()
  })

  it('answers none while they name no node, and never falls back to the browser\'s node for the list', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const ensure = vi.fn(async () => {})
    const page = publishing({ stamps: browser, ensure, chosen: () => ({ kind: 'own', handle: undefined }) })
    expect(await page.batches(context())).toEqual([])
    expect(ensure).not.toHaveBeenCalled()
    expect(browser).not.toHaveBeenCalled()
  })

  it('answers none when their node cannot be asked, still without the browser\'s node', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const page = publishing({ stamps: browser, chosen: own(async () => ({ ok: false, because: 'unauthorized' })) })
    expect(await page.batches(context())).toEqual([])
    expect(browser).not.toHaveBeenCalled()
  })

  it('lists the browser\'s node when they chose it', async () => {
    const ensure = vi.fn(async () => {})
    const page = publishing({ ensure, chosen: () => ({ kind: 'builtin', handle: undefined }) })
    expect(await page.batches(context())).toEqual([{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: 30 * 86_400 }])
    expect(ensure).toHaveBeenCalledTimes(1)
  })
})
