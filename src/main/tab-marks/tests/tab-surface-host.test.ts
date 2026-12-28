import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TabMarks } from '../marks.js'
import { createTabSurface, type TabSurfaceDeps } from '../tab-surface-host.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const A = 'https://a.example'
const B = 'https://b.example'

function setUp (over: { isPrivate?: boolean, allWindows?: () => Array<{ id: number }>, takeActivation?: TabSurfaceDeps<{ name: string }, { id: number }>['takeActivation'] } = {}) {
  const one = { id: 1 }
  const two = { id: 2 }
  const tabs = new Map<{ name: string }, { id: number }>()
  const tab = (name: string, window = one): { name: string } => { const page = { name }; tabs.set(page, window); return page }
  const deps = {
    marks: new TabMarks<{ name: string }>(),
    windowOf: (page: { name: string }) => tabs.get(page) ?? null,
    redraw: vi.fn(),
    setProgressBar: vi.fn(),
    setBadge: vi.fn(),
    allWindows: () => [one, two],
    isPrivate: false,
    notificationsAllowed: (origin: string) => origin === A,
    takeActivation: vi.fn(() => true),
    openDevTools: vi.fn(async () => true),
    ...over
  }
  return { deps, surface: createTabSurface(deps), tabs, tab, one, two }
}

const later = (): void => { vi.advanceTimersByTime(1000) }

describe('createTabSurface', () => {
  it('redraws the tab and puts each window\'s progress on its own taskbar entry, at most once a gap', () => {
    const { deps, surface, tab, one, two } = setUp()
    const a = tab('a')
    const b = tab('b', two)
    for (let i = 1; i <= 100; i++) surface.setProgress(a, A, i / 100)
    surface.setProgress(b, B, 'busy')
    later()
    expect(deps.redraw.mock.calls.length).toBeLessThanOrEqual(3)
    expect(deps.setProgressBar.mock.calls).toEqual([[one, 0.01], [one, 1], [two, 'busy']])
    surface.setProgress(a, A, null)
    later()
    expect(deps.setProgressBar).toHaveBeenLastCalledWith(one, null)
  })

  it('takes a page\'s marks when it goes, and follows a tab to another window', () => {
    const { deps, surface, tabs, tab, one, two } = setUp()
    const a = tab('a')
    surface.setProgress(a, A, 0.5)
    later()
    tabs.set(a, two)
    surface.sync()
    later()
    expect(deps.setProgressBar.mock.calls.slice(-2)).toEqual([[one, null], [two, 0.5]])
    surface.forget(a)
    later()
    expect(deps.setProgressBar).toHaveBeenLastCalledWith(two, null)
  })

  it('counts on the dock only the sites the person lets notify', () => {
    const { deps, surface, tab } = setUp()
    surface.setBadge(tab('b'), B, 9)
    later()
    expect(deps.setBadge).not.toHaveBeenCalled()
    const a = tab('a')
    surface.setBadge(a, A, 3)
    later()
    expect(deps.setBadge).toHaveBeenLastCalledWith(3, expect.anything())
    surface.setBadge(a, A, null)
    later()
    expect(deps.setBadge).toHaveBeenLastCalledWith(0, expect.anything())
  })

  it('puts the count on a window that opened after it was shown, once', () => {
    const open = [{ id: 1 }]
    const { deps, surface, tab } = setUp({ allWindows: () => open })
    surface.setBadge(tab('a', open[0]), A, 3)
    later()
    const second = { id: 2 }
    open.push(second)
    surface.sync()
    later()
    expect(deps.setBadge).toHaveBeenLastCalledWith(3, [second])
    surface.sync()
    later()
    expect(deps.setBadge).toHaveBeenCalledTimes(2)
  })

  it('puts nothing on the taskbar or dock from a private window, and still marks the tab', () => {
    const { deps, surface, tab } = setUp({ isPrivate: true })
    const a = tab('a')
    surface.setProgress(a, A, 0.5)
    surface.setBadge(a, A, 3)
    later()
    expect(deps.redraw).toHaveBeenCalled()
    expect(deps.marks.get(a)).toMatchObject({ progress: 0.5, badge: 3 })
    expect(deps.setProgressBar).not.toHaveBeenCalled()
    expect(deps.setBadge).not.toHaveBeenCalled()
  })

  it('ignores a page that is not a tab', async () => {
    const { deps, surface } = setUp()
    const stray = { name: 'embed guest' }
    surface.setProgress(stray, A, 0.5)
    surface.setBadge(stray, A, 1)
    later()
    expect(deps.marks.pages).toEqual([])
    expect(await surface.openDevTools(stray)).toBe(false)
    expect(deps.openDevTools).not.toHaveBeenCalled()
  })

  it('opens developer tools only with a click or key press the browser saw', async () => {
    const { deps, surface, tab } = setUp({ takeActivation: vi.fn(() => false) })
    expect(await surface.openDevTools(tab('a'))).toBe(false)
    expect(deps.openDevTools).not.toHaveBeenCalled()
    const clicked = setUp()
    expect(await clicked.surface.openDevTools(clicked.tab('a'))).toBe(true)
    expect(clicked.deps.openDevTools).toHaveBeenCalledTimes(1)
  })
})
