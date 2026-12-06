import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { loadReadings, recordLoadProgress, recordPageShown } from '../load-progress-store.js'
import { loadingScreenOverlay } from '../loading-screen-overlay.js'
import { closeCoverForReadyPage } from '../page-ready.js'

vi.mock('../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))
vi.mock('../load-progress-store.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../load-progress-store.js')>()
  return { ...actual, recordPageShown: vi.fn(actual.recordPageShown) }
})

const told = vi.mocked(recordPageShown)

/** The tab the window shows is `tab-1`, and a cover is shown over it. */
function rig (): { handler: ReturnType<typeof loadingScreenOverlay.attach>, window: unknown } {
  const window = { tabs: { getState: () => ({ activeTabId: 'tab-1' }) } }
  return { handler: loadingScreenOverlay.attach({ window, close: vi.fn(), send: vi.fn() } as unknown as OverlayWindow), window }
}

const hostOf = (n: number): string => `bafyshown${String(n)}.ipfs.orivon`
const urlOf = (n: number): string => `https://${hostOf(n)}/docs/`
const partitionOf = (n: number): string => `https://${hostOf(n)}`
const step = { stage: 'page', by: "Orivon's IPFS node", label: 'Fetching /docs/', state: 'done', startedMs: 5, endedMs: 40 } as const
const steps = (startedAt: number, ended?: 'loaded' | 'failed'): LoadSteps => ({ startedAt, steps: [step], ...(ended !== undefined && { ended }) })

/** The cover closes because the page's document is ready, as the watcher closes it, over the tab it covers. */
const closeReady = (rigged: ReturnType<typeof rig>, tabId = 'tab-1'): void => {
  closeCoverForReadyPage(rigged.window as Parameters<typeof closeCoverForReadyPage>[0], tabId, () => { rigged.handler.closed?.('request') })
}

beforeEach(() => {
  vi.useFakeTimers()
  told.mockClear()
  BUILTIN_ADDRESSES.claimSchemes(ipfsClaims())
})
afterEach(() => { vi.useRealTimers(); BUILTIN_ADDRESSES.claimSchemes([]) })

describe('the loading-screen overlay: telling a report when the page was shown', () => {
  /** A show, and the turn after it in which the store's steps are handed over. */
  const showing = (rigged: ReturnType<typeof rig>, payload: unknown): void => {
    rigged.handler.show?.(payload)
    vi.advanceTimersByTime(0)
  }

  it('tells the store the load it followed was shown, when its cover closes because the page\'s document was ready', () => {
    const startedAt = Date.now() - 4000
    const rigged = rig()
    showing(rigged, { url: urlOf(1), route: 'nym' })
    recordLoadProgress(hostOf(1), partitionOf(1), 'nym', steps(startedAt, 'loaded'))
    closeReady(rigged)
    expect(told).toHaveBeenCalledTimes(1)
    expect(told).toHaveBeenCalledWith(hostOf(1), partitionOf(1), 'nym', startedAt)
    expect(loadReadings()[0]?.shownMs).toBeGreaterThanOrEqual(4000)
    expect(loadReadings()[0]?.shownMs).toBeLessThan(5000)
  })

  it('tells it once however many times the cover closes afterwards', () => {
    const rigged = rig()
    showing(rigged, { url: urlOf(2) })
    recordLoadProgress(hostOf(2), partitionOf(2), 'direct', steps(Date.now() - 100, 'loaded'))
    closeReady(rigged)
    closeReady(rigged)
    rigged.handler.closed?.('tab-switch')
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('tells nothing when the cover closes for any other reason than the page being ready', () => {
    const rigged = rig()
    showing(rigged, { url: urlOf(3) })
    recordLoadProgress(hostOf(3), partitionOf(3), 'direct', steps(Date.now() - 100, 'loaded'))
    for (const reason of ['request', 'escape', 'blur', 'tab-switch', 'navigation', 'layout', 'replaced', 'window-closed'] as const) rigged.handler.closed?.(reason)
    expect(told).not.toHaveBeenCalled()
  })

  it('tells nothing for the close of a cover over another tab than the one it covers', () => {
    const rigged = rig()
    showing(rigged, { url: urlOf(4) })
    recordLoadProgress(hostOf(4), partitionOf(4), 'direct', steps(Date.now() - 100, 'loaded'))
    closeReady(rigged, 'tab-2')
    expect(told).not.toHaveBeenCalled()
  })

  it('tells nothing for a load that failed, one that goes on, or one it never heard of', () => {
    const failed = rig()
    showing(failed, { url: urlOf(5) })
    recordLoadProgress(hostOf(5), partitionOf(5), 'direct', steps(Date.now() - 100, 'failed'))
    closeReady(failed)
    const going = rig()
    showing(going, { url: urlOf(6) })
    recordLoadProgress(hostOf(6), partitionOf(6), 'direct', steps(Date.now() - 100))
    closeReady(going)
    const unheard = rig()
    showing(unheard, { url: urlOf(7) })
    closeReady(unheard)
    expect(told).not.toHaveBeenCalled()
  })

  it('tells nothing for a load that ended before the navigation it covers: that is not the load the page was served from', () => {
    const before = Date.now() - 5000
    recordLoadProgress(hostOf(8), partitionOf(8), 'direct', steps(before, 'loaded'))
    const rigged = rig()
    showing(rigged, { url: urlOf(8), startedAt: Date.now() })
    closeReady(rigged)
    expect(told).not.toHaveBeenCalled()
  })

  it('tells nothing for a cover that shows words a caller brought, which follows no load', () => {
    const rigged = rig()
    showing(rigged, { url: urlOf(9), text: { title: 'Setting up Ledger', detail: '', busy: true } })
    recordLoadProgress(hostOf(9), partitionOf(9), 'direct', steps(Date.now() - 100, 'loaded'))
    closeReady(rigged)
    expect(told).not.toHaveBeenCalled()
  })

  it('tells the load a cover shown again within a moment started from, when the load had ended before it closed the first time', async () => {
    const startedAt = Date.now() - 100
    const rigged = rig()
    showing(rigged, { url: urlOf(10) })
    recordLoadProgress(hostOf(10), partitionOf(10), 'direct', steps(startedAt, 'loaded'))
    rigged.handler.closed?.('tab-switch')
    showing(rigged, { url: urlOf(10) })
    await Promise.resolve()
    closeReady(rigged)
    expect(told).toHaveBeenCalledTimes(1)
    expect(told).toHaveBeenCalledWith(hostOf(10), partitionOf(10), 'direct', startedAt)
  })
})
