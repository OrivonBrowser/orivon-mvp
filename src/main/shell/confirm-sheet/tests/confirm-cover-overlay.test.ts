import { describe, expect, it, vi } from 'vitest'

vi.mock('../../../overlays/tab-slots.js', () => ({ slotClosed: vi.fn() }))

const { confirmCoverOverlay, coverIsUp } = await import('../confirm-cover-overlay.js')
const { slotClosed } = await import('../../../overlays/tab-slots.js')

interface FakeContents { listeners: Map<string, Set<unknown>>, on: (event: string, listener: unknown) => void, removeListener: (event: string, listener: unknown) => void, isDestroyed: () => boolean, destroyed: boolean }

function fakeContents (): FakeContents {
  const listeners = new Map<string, Set<unknown>>()
  const contents: FakeContents = {
    listeners,
    destroyed: false,
    on: (event, listener) => { listeners.set(event, (listeners.get(event) ?? new Set()).add(listener)) },
    removeListener: (event, listener) => { listeners.get(event)?.delete(listener) },
    isDestroyed: () => contents.destroyed
  }
  return contents
}

function setup (tabs: Record<string, FakeContents>) {
  const window = { tabs: { ids: () => Object.keys(tabs), liveWebContents: (id: string) => tabs[id] } }
  const handler = confirmCoverOverlay.attach({ window, services: {}, send: () => {}, close: () => {} } as never)
  return { window, handler }
}

const count = (contents: FakeContents, event: string): number => contents.listeners.get(event)?.size ?? 0

describe('the confirmation wash', () => {
  it('is a transparent cover over the whole tab area that holds input away from the page', () => {
    expect(confirmCoverOverlay).toMatchObject({ layer: 'cover', surface: 'clear', focus: 'never', blocksInput: true, placement: { kind: 'pane', scope: 'tab-area' } })
    expect(confirmCoverOverlay.closeOn.tabSwitch).toBe(true)
  })

  it('drops the keys and the pointer of every tab of the window while it shows, and stops when it closes', () => {
    const first = fakeContents()
    const second = fakeContents()
    const { handler } = setup({ a: first, b: second })
    handler.show?.({})
    for (const contents of [first, second]) {
      expect(count(contents, 'before-input-event')).toBe(1)
      expect(count(contents, 'before-mouse-event')).toBe(1)
    }
    const prevented = vi.fn()
    ;[...first.listeners.get('before-input-event') ?? []].forEach((listener) => { (listener as (event: { preventDefault: () => void }) => void)({ preventDefault: prevented }) })
    expect(prevented).toHaveBeenCalledOnce()
    handler.closed?.('request')
    for (const contents of [first, second]) {
      expect(count(contents, 'before-input-event')).toBe(0)
      expect(count(contents, 'before-mouse-event')).toBe(0)
    }
  })

  it('shows again without stacking a second listener', () => {
    const only = fakeContents()
    const { handler } = setup({ a: only })
    handler.show?.({})
    handler.show?.({})
    expect(count(only, 'before-input-event')).toBe(1)
  })

  it('lets go of a tab that was destroyed meanwhile without failing', () => {
    const only = fakeContents()
    const { handler } = setup({ a: only })
    handler.show?.({})
    only.destroyed = true
    expect(() => handler.closed?.('tab-switch')).not.toThrow()
  })

  it('reports itself drawn only when its page says so, and not after it closed', () => {
    const { window, handler } = setup({})
    expect(coverIsUp(window)).toBe(false)
    handler.request({ type: 'something-else' })
    expect(coverIsUp(window)).toBe(false)
    handler.request({ type: 'drawn' })
    expect(coverIsUp(window)).toBe(true)
    handler.closed?.('request')
    expect(coverIsUp(window)).toBe(false)
  })

  it('tells the tab slots why it closed', () => {
    const { window, handler } = setup({})
    handler.closed?.('tab-switch')
    expect(slotClosed).toHaveBeenCalledWith(window, 'confirm-cover', 'tab-switch')
  })
})
