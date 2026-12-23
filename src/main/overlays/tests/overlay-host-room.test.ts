// The room an overlay's handler is told it may fill: the most height the window and the anchor leave its view, which the page's own height reports never change.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OverlayViewSpec } from '../overlay-view.js'
import { drawsAtOnce } from './draws-at-once.js'
import type { OverlayDef, OverlayWindow } from '../overlay-types.js'

interface FakeView { spec: OverlayViewSpec, bounds: { y: number, height: number } | null }

const { views } = vi.hoisted(() => ({ views: [] as FakeView[] }))

vi.mock('../overlay-view.js', () => ({
  focusedContents: () => undefined,
  createOverlayView: (spec: OverlayViewSpec) => {
    const view: FakeView = { spec, bounds: null }
    views.push(view)
    return {
      id: 100 + views.length,
      attach: () => {},
      detach: () => {},
      hide: () => {},
      reshow: () => {},
      setBounds: drawsAtOnce(spec, (bounds: { y: number, height: number }) => { view.bounds = bounds }),
      focusWhenReady: () => {},
      send: () => {},
      refreshBackground: () => {},
      isDestroyed: () => false,
      destroy: () => {}
    }
  }
}))
vi.mock('../../shell/theme-colors.js', () => ({ onThemeUpdated: () => () => {} }))

const { createOverlayHost } = await import('../overlay-host.js')

/** The window's content height, which a test moves. */
const window = { height: 800 }
/** The window the handler of the overlay under test was given. */
const seen: { window: OverlayWindow | undefined } = { window: undefined }

const ANCHOR = { x: 20, y: 52, width: 200, height: 6 }

function bubble (placement: OverlayDef['placement']): OverlayDef {
  return {
    name: 'bubble', placement, surface: 'panel', focus: 'never', layer: 'bar',
    closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false }, keep: 'fresh',
    height: { initial: 170, min: 110, max: 680 },
    attach: (win) => { seen.window = win; return { request: () => undefined } }
  }
}

function setup (placement: OverlayDef['placement']): ReturnType<typeof createOverlayHost> {
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1280, height: window.height }), isFocused: () => true }
  return createOverlayHost({
    win: win as never, contentView: {} as never, dirname: '/app', defs: [bubble(placement)],
    context: () => ({ window: { chrome: { webContents: { id: 5 } } }, services: { windows: { all: () => [{ window: win }] } } }) as never,
    area: () => ({ x: 0, y: 76, width: 1280, height: window.height - 76 }), activeContents: () => undefined
  })
}

afterEach(() => { views.length = 0; seen.window = undefined; window.height = 800 })

describe('createOverlayHost: the room a handler is told', () => {
  it('is the overlay\'s largest height while the window leaves more', () => {
    const host = setup({ kind: 'anchor', width: 440, align: 'left' })
    host.show('bubble', ANCHOR)
    expect(seen.window?.room?.()).toBe(680)
  })

  it('is what a short window leaves under the anchor, the edge kept, however tall the page said it is', () => {
    window.height = 737
    const host = setup({ kind: 'anchor', width: 440, align: 'left' })
    host.show('bubble', ANCHOR)
    views[0]?.spec.port.size(900)
    expect(views[0]?.bounds?.height).toBe(665)
    expect(seen.window?.room?.()).toBe(665)
    // The page reporting a small height again does not shrink the room it is told.
    views[0]?.spec.port.size(150)
    expect(seen.window?.room?.()).toBe(665)
  })

  it('follows the window as it shrinks and grows', () => {
    const host = setup({ kind: 'anchor', width: 440, align: 'left' })
    host.show('bubble', ANCHOR)
    window.height = 500
    host.relayout()
    expect(seen.window?.room?.()).toBe(428)
    window.height = 800
    host.relayout()
    expect(seen.window?.room?.()).toBe(680)
  })

  it('is never under the overlay\'s smallest height', () => {
    window.height = 150
    const host = setup({ kind: 'anchor', width: 440, align: 'left' })
    host.show('bubble', ANCHOR)
    expect(seen.window?.room?.()).toBe(110)
  })

  it('is the area less its edges for a sheet centred in the page area', () => {
    window.height = 600
    const host = setup({ kind: 'area', at: 'center', width: 440 })
    host.show('bubble')
    expect(seen.window?.room?.()).toBe(508)
  })
})
