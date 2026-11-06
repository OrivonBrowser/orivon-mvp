import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hideReveal, isRevealOpen, startReveal } from '../views/reveal.js'
import type { AccountRow, PageContext } from '../types.js'

const ACCOUNT: AccountRow = { id: 'a1', kind: 'phrase', name: 'Main', type: 'Recovery phrase on this computer', createdAt: 0, backedUp: true, locked: false, persisted: true }

function context (reply: unknown): { ctx: PageContext, repaints: () => number, requests: string[] } {
  let repaints = 0
  const requests: string[] = []
  const ctx = {
    isPrivate: false, available: true, keyring: true, accounts: [ACCOUNT], unreadable: 0,
    request: async (type: string) => { requests.push(type); return await Promise.resolve(type === 'reveal' ? reply : { ok: true }) },
    openPage: () => {}, navigate: () => {}, repaint: () => { repaints += 1 }, say: () => {}, announce: () => {}
  } as unknown as PageContext
  return { ctx, repaints: () => repaints, requests }
}

const SHOWN = { ok: true, words: ['one', 'two'], hideMs: 60_000 }

describe('the phrase on screen', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.stubGlobal('document', { querySelector: () => null })
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })

  it('goes after the time main named, and the page is drawn again', async () => {
    const { ctx, repaints, requests } = context(SHOWN)
    await startReveal(ACCOUNT, 'show', ctx)
    expect(isRevealOpen()).toBe(true)
    const drawn = repaints()
    vi.advanceTimersByTime(59_999)
    expect(isRevealOpen()).toBe(true)
    vi.advanceTimersByTime(1)
    expect(isRevealOpen()).toBe(false)
    expect(repaints()).toBe(drawn + 1)
    expect(requests).toContain('hide')
  })

  it('is drawn away when a second Show is cancelled, so no words wait on screen', async () => {
    const first = context(SHOWN)
    await startReveal(ACCOUNT, 'show', first.ctx)
    const second = context({ ok: false, reason: 'cancelled' })
    const before = second.repaints()
    await startReveal(ACCOUNT, 'show', second.ctx)
    expect(isRevealOpen()).toBe(false)
    expect(second.repaints()).toBe(before + 1)
  })

  it('hideReveal alone repaints nothing: leaving a view runs during a draw', async () => {
    const { ctx, repaints } = context(SHOWN)
    await startReveal(ACCOUNT, 'show', ctx)
    const drawn = repaints()
    hideReveal(ctx)
    expect(repaints()).toBe(drawn)
  })
})
