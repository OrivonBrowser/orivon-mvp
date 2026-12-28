import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createSiteDataHold, FRESH_MS, PROBE_WAIT_MS } from '../site-data-hold.js'

const SITE = 'https://shop.eth'

/** A probe the spec settles by hand. */
function probe () {
  const calls: string[] = []
  const pending: Array<{ origin: string, settle: (keeps: boolean) => void, fail: (error: Error) => void }> = []
  return {
    calls,
    pending,
    read: async (origin: string): Promise<boolean> => {
      calls.push(origin)
      return await new Promise<boolean>((resolve, reject) => { pending.push({ origin, settle: resolve, fail: reject }) })
    }
  }
}

describe('what a site keeps in this browser, as the shell stamps it', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('knows nothing of a site before it is read, and stamps nothing for it', () => {
    const hold = createSiteDataHold({ probe: probe().read })
    expect(hold.keeps(SITE)).toBe(false)
  })

  it('keeps the answer of the read, and a read answers each site by its own origin', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read })
    const first = hold.refresh(SITE)
    reads.pending[0]?.settle(true)
    await first
    const other = hold.refresh('https://empty.eth')
    reads.pending[1]?.settle(false)
    await other
    expect(hold.keeps(SITE)).toBe(true)
    expect(hold.keeps('https://empty.eth')).toBe(false)
    expect(reads.calls).toEqual([SITE, 'https://empty.eth'])
  })

  it('reads a site once while the answer is fresh, and again when it is not', async () => {
    const reads = probe()
    const now = { at: 1_000 }
    const hold = createSiteDataHold({ probe: reads.read, now: () => now.at })
    const first = hold.refresh(SITE)
    reads.pending[0]?.settle(false)
    await first
    now.at += FRESH_MS - 1
    await hold.refresh(SITE)
    expect(reads.calls).toHaveLength(1)
    now.at += 2
    const again = hold.refresh(SITE)
    reads.pending[1]?.settle(true)
    await again
    expect(reads.calls).toHaveLength(2)
    expect(hold.keeps(SITE)).toBe(true)
  })

  it('shares one read among the requests that ask while it runs', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read })
    const asks = [hold.refresh(SITE), hold.refresh(SITE), hold.refresh(SITE)]
    reads.pending[0]?.settle(true)
    await Promise.all(asks)
    expect(reads.calls).toHaveLength(1)
    expect(hold.keeps(SITE)).toBe(true)
  })

  it('takes a read that fails as data kept, since a site it cannot read is not one to trust', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read })
    const asked = hold.refresh(SITE)
    reads.pending[0]?.fail(new Error('the storage document did not open'))
    await asked
    expect(hold.keeps(SITE)).toBe(true)
  })

  it('stops a page load waiting for a read that does not end, takes the site as keeping data, and takes the late answer when it comes', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read })
    const asked = hold.refresh(SITE)
    await vi.advanceTimersByTimeAsync(PROBE_WAIT_MS)
    await asked
    expect(hold.keeps(SITE)).toBe(true)
    reads.pending[0]?.settle(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(hold.keeps(SITE)).toBe(false)
  })

  it('does not wait again for a read that has already run longer than a request waits', async () => {
    const reads = probe()
    const now = { at: 1_000 }
    const hold = createSiteDataHold({ probe: reads.read, now: () => now.at })
    const first = hold.refresh(SITE)
    await vi.advanceTimersByTimeAsync(PROBE_WAIT_MS)
    await first
    now.at += PROBE_WAIT_MS + FRESH_MS
    await hold.refresh(SITE)
    expect(reads.calls).toHaveLength(1)
    expect(hold.keeps(SITE)).toBe(true)
  })

  it('forgets every answer', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read })
    const asked = hold.refresh(SITE)
    reads.pending[0]?.settle(true)
    await asked
    hold.forgetAll()
    expect(hold.keeps(SITE)).toBe(false)
  })

  it('keeps no more sites than it needs to, the oldest answer going first', async () => {
    const reads = probe()
    const hold = createSiteDataHold({ probe: reads.read, max: 2 })
    for (const name of ['a', 'b', 'c']) {
      const asked = hold.refresh(`https://${name}.eth`)
      reads.pending.at(-1)?.settle(true)
      await asked
    }
    expect(['a', 'b', 'c'].map((name) => hold.keeps(`https://${name}.eth`))).toEqual([false, true, true])
  })
})
