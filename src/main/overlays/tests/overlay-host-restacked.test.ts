// A handler may keep a view of its own right over its overlay's view: the host tells it when it has just put that view back on top, and
// lets it read where the view sits and how its page is zoomed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { OverlayViewSpec } from '../overlay-view.js'
import { drawsAtOnce } from './draws-at-once.js'
import type { OverlayDef, OverlayWindow } from '../overlay-types.js'

interface FakeView { name: string, spec: OverlayViewSpec, destroyed: boolean }

const { views, order } = vi.hoisted(() => ({ views: [] as FakeView[], order: [] as string[] }))

vi.mock('../overlay-view.js', () => ({
  focusedContents: () => undefined,
  createOverlayView: (spec: OverlayViewSpec) => {
    const view: FakeView = { name: spec.def.name, spec, destroyed: false }
    views.push(view)
    return {
      id: 100 + views.length,
      attach: () => { order.push(`attach ${view.name}`) },
      detach: () => {},
      hide: () => {},
      reshow: () => {},
      setBounds: drawsAtOnce(spec),
      getBounds: () => ({ x: 40, y: 150, width: 800, height: 600 }),
      zoomFactor: () => 1.5,
      focusWhenReady: () => {},
      focus: () => { order.push(`focus ${view.name}`) },
      isFocused: () => false,
      send: () => {},
      refreshBackground: () => {},
      isDestroyed: () => view.destroyed,
      destroy: () => { view.destroyed = true }
    }
  }
}))
vi.mock('../../shell/theme-colors.js', () => ({ onThemeUpdated: () => () => {} }))

const { createOverlayHost } = await import('../overlay-host.js')

const AREA = { x: 0, y: 104, width: 1200, height: 696 }
const seen: { window: OverlayWindow | undefined, restacked: Mock<() => void> } = { window: undefined, restacked: vi.fn<() => void>() }

const sheet: OverlayDef = {
  name: 'sheet', placement: { kind: 'pane', scope: 'tab-area' }, surface: 'clear', focus: 'never', layer: 'cover',
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false }, keep: 'warm',
  attach: (window) => {
    seen.window = window
    return { request: () => undefined, restacked: () => { order.push('restacked sheet'); seen.restacked() } }
  }
}

function setup (): ReturnType<typeof createOverlayHost> {
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), isFocused: () => true }
  return createOverlayHost({
    win: win as never, contentView: {} as never, dirname: '/app', defs: [sheet],
    context: () => ({ window: { chrome: { webContents: { id: 5 } } }, services: { windows: { all: () => [{ window: win }] } } }) as never,
    area: () => AREA, paneArea: () => AREA, activeContents: () => undefined
  })
}

afterEach(() => { views.length = 0; order.length = 0; seen.window = undefined; seen.restacked = vi.fn<() => void>() })

describe('createOverlayHost: a handler with a view over its own', () => {
  it('is told after its view is back on top, once per restack', async () => {
    const host = setup()
    host.show('sheet')
    for (const view of views) await view.spec.port.ready()
    order.length = 0
    host.restack()
    expect(order).toEqual(['attach sheet', 'restacked sheet'])
  })

  it('is told nothing when the hook throws, and the stack still gets put right', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const host = setup()
    host.show('sheet')
    for (const view of views) await view.spec.port.ready()
    seen.restacked.mockImplementation(() => { throw new Error('boom') })
    expect(() => { host.restack() }).not.toThrow()
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('gives the keyboard to its own page when it asks, while it is open and not after', async () => {
    const host = setup()
    host.show('sheet')
    for (const view of views) await view.spec.port.ready()
    order.length = 0
    seen.window?.focusView?.()
    expect(order).toEqual(['focus sheet'])
    host.close('sheet')
    order.length = 0
    seen.window?.focusView?.()
    expect(order).toEqual([])
  })

  it('reads where its view sits and how its page is zoomed, and nothing once the view is gone', () => {
    const host = setup()
    host.show('sheet')
    expect(seen.window?.viewBounds?.()).toEqual({ bounds: { x: 40, y: 150, width: 800, height: 600 }, zoom: 1.5 })
    for (const view of views) view.destroyed = true
    expect(seen.window?.viewBounds?.()).toBeNull()
  })
})
