import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LoadSteps } from '../../../protocols/resolution/progress.js'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import { loadingScreenOverlay } from '../loading-screen-overlay.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

type Listener = (steps: LoadSteps) => void

const store = vi.hoisted(() => ({ listeners: [] as Array<(steps: unknown) => void>, kept: undefined as unknown, unsubscribed: 0 }))
vi.mock('../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn(), hasAsk: () => false }))
// A store that tells what it keeps a moment after the subscription returned, as one that delivers on a microtask does.
vi.mock('../load-progress-store.js', () => ({
  onLoadProgress: (_host: string, _partition: string, _route: string, listener: Listener) => {
    store.listeners.push(listener as (steps: unknown) => void)
    if (store.kept !== undefined) queueMicrotask(() => { listener(store.kept as LoadSteps) })
    return () => { store.unsubscribed += 1 }
  }
}))

const KEPT: LoadSteps = { startedAt: 1000, steps: [{ stage: 'name', by: 'ENS', label: 'Finding where a.eth points', state: 'running', startedMs: 0 }] }
const NEWER: LoadSteps = { startedAt: 1000, steps: [...KEPT.steps, { stage: 'content', by: 'IPFS', label: 'Loading the content', state: 'running', startedMs: 40 }] }

function rig (): { handler: ReturnType<typeof loadingScreenOverlay.attach>, send: ReturnType<typeof vi.fn> } {
  const send = vi.fn()
  return { handler: loadingScreenOverlay.attach({ window: { tabs: { getState: () => ({ activeTabId: 'tab-1' }) } }, close: vi.fn(), send } as unknown as OverlayWindow), send }
}

beforeEach(() => {
  vi.useFakeTimers()
  store.listeners = []
  store.kept = undefined
  store.unsubscribed = 0
})
afterEach(() => { vi.useRealTimers() })

describe('the loading-screen overlay when the store tells what it keeps after the subscription returned', () => {
  it('sends the kept steps once the show is out, never before it, and only once', async () => {
    store.kept = KEPT
    const { handler, send } = rig()
    const view = handler.show?.({ url: 'https://a.eth/' })
    expect(view).toMatchObject({ steps: { steps: [{ label: 'Opening the page', state: 'running' }] } })
    await Promise.resolve()
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({ type: 'steps', steps: KEPT })
    vi.advanceTimersByTime(1000)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends a report that comes after that at once', async () => {
    const { handler, send } = rig()
    handler.show?.({ url: 'https://a.eth/' })
    vi.advanceTimersByTime(0)
    store.listeners[0]?.(NEWER)
    expect(send).toHaveBeenCalledWith({ type: 'steps', steps: NEWER })
  })

  it('holds a report that arrives within the turn of the show until the turn is over, once', () => {
    const { handler, send } = rig()
    handler.show?.({ url: 'https://a.eth/' })
    store.listeners[0]?.(KEPT)
    store.listeners[0]?.(NEWER)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(0)
    expect(send).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledWith({ type: 'steps', steps: NEWER })
  })

  it('sends nothing of a load it stopped following, even when the store tells late', async () => {
    store.kept = KEPT
    const { handler, send } = rig()
    handler.show?.({ url: 'https://a.eth/' })
    handler.closed?.('tab-switch')
    await Promise.resolve()
    vi.advanceTimersByTime(1000)
    expect(send.mock.calls).toEqual([[{ type: 'stop' }]])
    expect(store.unsubscribed).toBe(1)
  })
})
