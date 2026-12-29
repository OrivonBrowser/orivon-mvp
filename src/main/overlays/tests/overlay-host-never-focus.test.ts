// A `never` overlay joins its window once its page has committed: a view attached before that takes the keyboard from
// whatever held it, as the page commits.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { OverlayViewSpec } from '../overlay-view.js'
import { CLOSE_LIKE_BAR, CLOSE_LIKE_POPUP } from '../overlay-types.js'
import type { OverlayDef } from '../overlay-types.js'

interface FakeView { spec: OverlayViewSpec, log: string[] }

const { views } = vi.hoisted(() => ({ views: [] as FakeView[] }))

vi.mock('../overlay-view.js', () => ({
  focusedContents: () => undefined,
  createOverlayView: (spec: OverlayViewSpec) => {
    const view: FakeView = { spec, log: [] }
    views.push(view)
    return {
      id: 100 + views.length,
      attach: () => { view.log.push('attach') },
      detach: () => { view.log.push('detach') },
      hide: () => { view.log.push('hide') },
      setBounds: () => {},
      focusWhenReady: () => { view.log.push('focus') },
      send: () => {},
      refreshBackground: () => {},
      isDestroyed: () => false,
      destroy: () => { view.log.push('destroy') }
    }
  }
}))
vi.mock('../../shell/theme-colors.js', () => ({ onThemeUpdated: () => () => {} }))

const { createOverlayHost } = await import('../overlay-host.js')

const ANCHOR = { x: 900, y: 40, width: 30, height: 30 }

function def (name: string, patch: Partial<OverlayDef> = {}): OverlayDef {
  return {
    name, placement: { kind: 'anchor', width: 380, align: 'right' }, surface: 'panel', focus: 'never', layer: 'popup',
    closeOn: CLOSE_LIKE_POPUP, keep: 'resident', attach: () => ({ request: () => undefined }),
    ...patch
  } as OverlayDef
}

function setup (defs: OverlayDef[]): ReturnType<typeof createOverlayHost> {
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), isFocused: () => true }
  return createOverlayHost({
    win: win as never,
    contentView: {} as never,
    dirname: '/app',
    defs,
    context: () => ({ window: { chrome: { webContents: { id: 5 } } }, services: { windows: { all: () => [{ window: win }] } } }) as never,
    area: () => ({ x: 0, y: 76, width: 1200, height: 724 }),
    activeContents: () => undefined
  })
}

/** How many times the view was put in the window: a show attaches and then restacks, so more than one is one join. */
const attaches = (index: number): number => views[index]?.log.filter((entry) => entry === 'attach').length ?? 0

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000) })
afterEach(() => { vi.useRealTimers(); views.length = 0 })

/** The page takes its first show and draws it. */
const draws = async (index: number): Promise<void> => {
  await views[index]?.spec.port.ready()
  views[index]?.spec.port.size(200, true)
}

describe.each(['never', 'take'] as const)('createOverlayHost: a %s overlay joins the window once its page has drawn', (focus) => {
  it('attaches nothing while the page loads or lays out what it had before the show, and attaches when the show is drawn', async () => {
    const host = setup([def('o', { focus })])
    host.show('o', ANCHOR)
    expect(host.isOpen('o')).toBe(true)
    views[0]?.spec.port.size(40, false)
    await views[0]?.spec.port.ready()
    expect(attaches(0)).toBe(0)
    views[0]?.spec.port.size(200, true)
    expect(attaches(0)).toBeGreaterThan(0)
  })

  it('never attaches an overlay that closed before its page had drawn', async () => {
    const host = setup([def('o', { focus })])
    host.show('o', ANCHOR)
    host.close('o')
    await draws(0)
    expect(attaches(0)).toBe(0)
    expect(host.isOpen('o')).toBe(false)
  })

  it('does not attach it early when another overlay restacks the window', async () => {
    const host = setup([def('o', { focus, layer: 'bar', closeOn: CLOSE_LIKE_BAR }), def('p', { focus: 'take', keep: 'fresh' })])
    host.show('o', ANCHOR)
    host.show('p', ANCHOR)
    await draws(1)
    host.restack()
    expect(attaches(0)).toBe(0)
    await draws(0)
    expect(attaches(0)).toBeGreaterThan(0)
  })

  it('attaches one whose page has drawn before at once', async () => {
    const host = setup([def('o', { focus })])
    host.show('o', ANCHOR)
    await draws(0)
    host.close('o')
    const before = attaches(0)
    host.show('o', ANCHOR)
    expect(attaches(0)).toBeGreaterThan(before)
  })

  it('attaches once per show: a later height does not attach again', async () => {
    const host = setup([def('o', { focus })])
    host.show('o', ANCHOR)
    await draws(0)
    const once = attaches(0)
    views[0]?.spec.port.size(260, false)
    expect(once).toBeGreaterThan(0)
    expect(attaches(0)).toBe(once)
  })

  it('does not attach a view the renderer lost before its page had drawn', async () => {
    const host = setup([def('o', { focus })])
    host.show('o', ANCHOR)
    views[0]?.spec.onGone()
    await draws(0)
    expect(attaches(0)).toBe(0)
    expect(host.isOpen('o')).toBe(false)
  })
})

describe('createOverlayHost: a view built ahead of the click', () => {
  it('is the one the click shows, on screen once it has drawn what the click asked for', async () => {
    const host = setup([def('f', { focus: 'take', keep: 'fresh' })])
    host.prewarm('f')
    await views[0]?.spec.port.ready()
    host.show('f', ANCHOR)
    expect(views).toHaveLength(1)
    expect(attaches(0)).toBe(0)
    views[0]?.spec.port.size(200, true)
    expect(attaches(0)).toBeGreaterThan(0)
  })

  it('is given back when no click comes', () => {
    const host = setup([def('f', { focus: 'take', keep: 'fresh' })])
    host.prewarm('f')
    vi.advanceTimersByTime(10_000)
    host.show('f', ANCHOR)
    expect(views).toHaveLength(2)
  })
})

describe('createOverlayHost: a page that never draws', () => {
  it('gets a new view once, told the same show, and the overlay stays open meanwhile', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const closed = vi.fn()
    const host = setup([def('m', { focus: 'take', keep: 'warm', attach: () => ({ request: () => undefined, show: () => 'rows', closed }) })])
    host.show('m', ANCHOR)
    vi.advanceTimersByTime(5_000)
    expect(views).toHaveLength(2)
    expect(host.isOpen('m')).toBe(true)
    expect(closed).not.toHaveBeenCalled()
    await expect(views[1]?.spec.port.ready()).resolves.toEqual({ shown: true, payload: 'rows' })
    views[1]?.spec.port.size(200, true)
    expect(attaches(1)).toBeGreaterThan(0)
    vi.advanceTimersByTime(20_000)
    expect(views).toHaveLength(2)
    error.mockRestore()
  })

  it('leaves one that drew in time alone', async () => {
    const host = setup([def('m', { focus: 'take', keep: 'warm' })])
    host.show('m', ANCHOR)
    await draws(0)
    vi.advanceTimersByTime(20_000)
    expect(views).toHaveLength(1)
  })
})
