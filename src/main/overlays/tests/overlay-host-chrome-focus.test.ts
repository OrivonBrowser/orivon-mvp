// An overlay that asks for it hands the keyboard back to the window's own chrome when it closes, and not to the page that held it.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OverlayViewSpec } from '../overlay-view.js'
import { drawsAtOnce } from './draws-at-once.js'
import { CLOSE_LIKE_POPUP } from '../overlay-types.js'
import type { OverlayDef } from '../overlay-types.js'

const { focus } = vi.hoisted(() => ({ focus: { current: undefined as unknown } }))

vi.mock('../overlay-view.js', () => ({
  focusedContents: () => focus.current,
  createOverlayView: (spec: OverlayViewSpec) => ({
    id: 100,
    attach: () => {},
    detach: () => {},
    hide: () => {},
    setBounds: drawsAtOnce(spec),
    focusWhenReady: () => {},
    send: () => {},
    refreshBackground: () => {},
    isDestroyed: () => false,
    destroy: () => {}
  })
}))
vi.mock('../../shell/theme-colors.js', () => ({ onThemeUpdated: () => () => {} }))

const { createOverlayHost } = await import('../overlay-host.js')

const ANCHOR = { x: 900, y: 40, width: 30, height: 30 }
const chrome = { id: 5, focus: vi.fn(), isDestroyed: () => false }

function def (name: string, attach: OverlayDef['attach']): OverlayDef {
  return { name, placement: { kind: 'anchor', width: 380, align: 'right' }, surface: 'panel', focus: 'take', layer: 'popup', closeOn: CLOSE_LIKE_POPUP, keep: 'fresh', attach } as OverlayDef
}

function setup (defs: OverlayDef[], page: { id: number, focus: ReturnType<typeof vi.fn>, isDestroyed: () => boolean }): ReturnType<typeof createOverlayHost> {
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), isFocused: () => true }
  return createOverlayHost({
    win: win as never,
    contentView: {} as never,
    dirname: '/app',
    defs,
    context: () => ({ window: { chrome: { webContents: chrome } }, services: { windows: { all: () => [{ window: win }] } } }) as never,
    area: () => ({ x: 0, y: 76, width: 1200, height: 724 }),
    activeContents: () => page as never
  })
}

const pageOf = (): { id: number, focus: ReturnType<typeof vi.fn>, isDestroyed: () => boolean } => ({ id: 1, focus: vi.fn(), isDestroyed: () => false })

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000); chrome.focus.mockClear() })
afterEach(() => { vi.useRealTimers(); focus.current = undefined })

describe('createOverlayHost: focus returned to the chrome', () => {
  it('hands focus to the window\'s own chrome and not the page when the overlay asked for that, so the page sees no focus come back', () => {
    const page = pageOf()
    focus.current = page
    const plain = (): ReturnType<OverlayDef['attach']> => ({ request: () => undefined })
    const host = setup([def('sheet', plain), def('payment-sheet', (win) => ({ request: () => undefined, show: () => { win.returnFocusToChrome?.() } }))], page)
    host.show('payment-sheet', ANCHOR)
    host.close('payment-sheet')
    expect(chrome.focus).toHaveBeenCalledTimes(1)
    expect(page.focus).not.toHaveBeenCalled()
    host.show('sheet', ANCHOR)
    host.close('sheet')
    expect(page.focus).toHaveBeenCalledTimes(1)
    expect(chrome.focus).toHaveBeenCalledTimes(1)
  })

  it('asks for the chrome only while the overlay is open: a late call after it closed changes nothing', () => {
    const page = pageOf()
    focus.current = page
    let ask: (() => void) | undefined
    const host = setup([def('late', (win) => { ask = win.returnFocusToChrome; return { request: () => undefined } })], page)
    host.show('late', ANCHOR)
    host.close('late')
    ask?.()
    host.show('late', ANCHOR)
    host.close('late')
    expect(chrome.focus).not.toHaveBeenCalled()
    expect(page.focus).toHaveBeenCalledTimes(2)
  })
})
