// A page that fills its view (`height.fillView`) takes the room again when the window grows after it was squeezed.
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OverlayViewSpec } from '../overlay-view.js'
import { drawsAtOnce } from './draws-at-once.js'
import type { OverlayDef } from '../overlay-types.js'

interface FakeView { spec: OverlayViewSpec, bounds: { height: number } | null }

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
      setBounds: drawsAtOnce(spec, (bounds: { height: number }) => { view.bounds = bounds }),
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

const room = { height: 700 }

function sheet (fillView: boolean): OverlayDef {
  return {
    name: 'sheet', placement: { kind: 'area', at: 'center', width: 600 }, surface: 'panel', focus: 'never', layer: 'bar',
    closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false }, keep: 'fresh',
    height: { initial: 520, min: 320, max: 520, ...(fillView ? { fillView } : {}) },
    attach: () => ({ request: () => undefined })
  }
}

function setup (fillView: boolean): ReturnType<typeof createOverlayHost> {
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: room.height + 100 }), isFocused: () => true }
  return createOverlayHost({
    win: win as never, contentView: {} as never, dirname: '/app', defs: [sheet(fillView)],
    context: () => ({ window: { chrome: { webContents: { id: 5 } } }, services: { windows: { all: () => [{ window: win }] } } }) as never,
    area: () => ({ x: 0, y: 100, width: 1200, height: room.height }), activeContents: () => undefined
  })
}

afterEach(() => { views.length = 0; room.height = 700 })

describe('createOverlayHost: a page that fills its view', () => {
  it('is no taller than the room, and no shorter than its minimum', () => {
    room.height = 300
    const host = setup(true)
    host.show('sheet')
    expect(views[0]?.bounds?.height).toBe(320)
    room.height = 400
    host.relayout()
    expect(views[0]?.bounds?.height).toBe(384)
  })

  it('takes the room back when the window grows after the page reported the squeezed height', () => {
    room.height = 400
    const host = setup(true)
    host.show('sheet')
    views[0]?.spec.port.size(380)
    room.height = 700
    host.relayout()
    expect(views[0]?.bounds?.height).toBe(520)
  })

  it('leaves a page that sizes to its content at the height it reported', () => {
    room.height = 400
    const host = setup(false)
    host.show('sheet')
    views[0]?.spec.port.size(380)
    room.height = 700
    host.relayout()
    expect(views[0]?.bounds?.height).toBe(380)
  })
})
