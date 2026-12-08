import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OverlayWindow } from '../../overlays/overlay-types.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { BUBBLE_MS, createInstallBubble, installBubbleOverlay, showInstalledBubble } from '../install-bubble-overlay.js'
import type { BubbleAsk } from '../install-bubble-overlay.js'

const ASK: BubbleAsk = { name: 'Example package', picture: undefined, did: 'added', package: 'com.example.pkg', hasGui: false }

function shell (): { window: ShellWindow, show: ReturnType<typeof vi.fn>, openInternal: ReturnType<typeof vi.fn> } {
  const show = vi.fn()
  const openInternal = vi.fn()
  return { window: { overlays: { show }, tabs: { openInternal } } as unknown as ShellWindow, show, openInternal }
}

/** Asks for a bubble and returns the handler of the overlay the host would open for it. */
function shownBubble (ask: BubbleAsk = ASK): { handler: ReturnType<typeof createInstallBubble>, close: ReturnType<typeof vi.fn>, openInternal: ReturnType<typeof vi.fn>, view: unknown, payload: unknown, window: ShellWindow, show: ReturnType<typeof vi.fn> } {
  const { window, show, openInternal } = shell()
  showInstalledBubble(window, ask)
  const payload = show.mock.calls.at(-1)?.[2]
  const close = vi.fn()
  const handler = createInstallBubble({ window, close, send: vi.fn() } as unknown as OverlayWindow)
  const view = handler.show?.(payload)
  return { handler, close, openInternal, view, payload, window, show }
}

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('the bubble that says a package is in', () => {
  it('is a small panel at the top right that takes the keyboard and goes like a popup', () => {
    expect(installBubbleOverlay).toMatchObject({ name: 'install-bubble', placement: { kind: 'area', at: 'top-right' }, surface: 'panel', focus: 'take', layer: 'popup', keep: 'fresh' })
  })

  it('names the package, what happened to it and where Open goes', () => {
    expect(shownBubble().view).toEqual({ name: 'Example package', picture: undefined, did: 'added', opens: 'its entry' })
    expect(shownBubble({ ...ASK, did: 'updated', hasGui: true }).view).toEqual({ name: 'Example package', picture: undefined, did: 'updated', opens: 'its page' })
  })

  it('goes by itself after a few seconds', () => {
    const { close } = shownBubble()
    vi.advanceTimersByTime(BUBBLE_MS - 1)
    expect(close).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('stays while the pointer is on it and runs its course again once the pointer leaves', () => {
    const { handler, close } = shownBubble()
    handler.request({ type: 'hold' })
    vi.advanceTimersByTime(BUBBLE_MS * 3)
    expect(close).not.toHaveBeenCalled()
    handler.request({ type: 'release' })
    vi.advanceTimersByTime(BUBBLE_MS)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('opens the package\'s own page when it has one, and its place among the integrations otherwise, and closes', () => {
    const own = shownBubble({ ...ASK, hasGui: true })
    own.handler.request({ type: 'open' })
    expect(own.openInternal).toHaveBeenCalledWith('package-gui', '/GUI/com.example.pkg')
    expect(own.close).toHaveBeenCalledTimes(1)
    const plain = shownBubble()
    plain.handler.request({ type: 'open' })
    expect(plain.openInternal).toHaveBeenCalledWith('settings', '/integrations/package/com.example.pkg')
  })

  it('opens the package\'s place among the integrations for Manage', () => {
    const { handler, openInternal, close } = shownBubble({ ...ASK, hasGui: true })
    handler.request({ type: 'manage' })
    expect(openInternal).toHaveBeenCalledWith('settings', '/integrations/package/com.example.pkg')
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('goes nowhere for a command it does not know, or with more in it than a word', () => {
    const { handler, openInternal, close } = shownBubble()
    for (const command of [undefined, null, 'open', {}, { type: 'navigate' }, { type: 'open', url: 'https://evil.example' }, { type: 'manage', page: 'settings' }]) {
      expect(handler.request(command), JSON.stringify(command)).toBeUndefined()
    }
    expect(openInternal).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
  })

  it('shows nothing, and closes, for a payload main did not make', () => {
    const { window } = shell()
    const close = vi.fn()
    const handler = createInstallBubble({ window, close } as unknown as OverlayWindow)
    expect(handler.show?.({ token: 424242 })).toBeUndefined()
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('is forgotten once it closes, so its payload cannot be used again', () => {
    const { handler, payload, window } = shownBubble()
    handler.closed?.('escape')
    const close = vi.fn()
    const again = createInstallBubble({ window, close } as unknown as OverlayWindow)
    expect(again.show?.(payload)).toBeUndefined()
  })

  it('is replaced by the next one in the same window', () => {
    const { window, show } = shell()
    showInstalledBubble(window, ASK)
    const first = show.mock.calls[0]?.[2]
    showInstalledBubble(window, { ...ASK, name: 'Second' })
    const second = show.mock.calls[1]?.[2]
    const close = vi.fn()
    const handler = createInstallBubble({ window, close } as unknown as OverlayWindow)
    expect(handler.show?.(first)).toBeUndefined()
    expect(handler.show?.(second)).toMatchObject({ name: 'Second' })
  })

  it('opens a name that would break out of the address as the one name it is, not as another page', () => {
    const { handler, openInternal } = shownBubble({ ...ASK, package: 'com.example.pkg/../../settings', hasGui: true })
    handler.request({ type: 'open' })
    const [page, path] = openInternal.mock.calls[0] ?? []
    expect(page).toBe('package-gui')
    expect(path).toMatch(/^\/GUI\/com\.example\.pkg%2F/)
    expect(path).not.toMatch(/\/\.\.\//)
  })
})
