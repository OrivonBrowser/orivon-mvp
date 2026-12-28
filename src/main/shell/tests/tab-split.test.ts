import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubsystemContext } from '../../registry.js'
import { GAP } from '../split-model.js'
import { HtmlFullscreen } from '../fullscreen.js'
import { openWebContent } from '../../startup/web-ready.js'

// Web pages may load: tab-open-web-ready.test.ts is the one that holds the gate shut.
openWebContent()

// A tab manager over fake views, with a content view that keeps the order its
// children were added in: what matters in a split is which views are on screen,
// where, and in what order.
interface FakeContents extends EventEmitter {
  loadURL: ReturnType<typeof vi.fn>
  isDestroyed: ReturnType<typeof vi.fn>
  isLoading: () => boolean
  getURL: () => string
  getTitle: () => string
  navigationHistory: { canGoBack: () => boolean, canGoForward: () => boolean, getAllEntries: () => Array<{ url: string, title: string }>, getActiveIndex: () => number }
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  ipc: { on: ReturnType<typeof vi.fn> }
  close: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
  setAudioMuted: ReturnType<typeof vi.fn>
  isCurrentlyAudible: ReturnType<typeof vi.fn>
}
interface RecordedView { webContents: FakeContents, setBounds: ReturnType<typeof vi.fn>, setVisible: ReturnType<typeof vi.fn>, setBackgroundColor: ReturnType<typeof vi.fn>, name: string }
const createdViews: RecordedView[] = []

function makeFakeWebContents (): FakeContents {
  const emitter = new EventEmitter() as FakeContents
  let destroyed = false
  emitter.loadURL = vi.fn(async () => {})
  emitter.isDestroyed = vi.fn(() => destroyed)
  emitter.isLoading = () => false
  emitter.getURL = () => 'https://a.example/'
  emitter.getTitle = () => ''
  emitter.navigationHistory = { canGoBack: () => false, canGoForward: () => false, getAllEntries: () => [], getActiveIndex: () => -1 }
  emitter.setWindowOpenHandler = vi.fn()
  emitter.ipc = { on: vi.fn() }
  emitter.close = vi.fn(() => { destroyed = true; emitter.emit('destroyed') })
  emitter.focus = vi.fn()
  // What every tab's signals call on a real page: a stand-in without them makes each tab log an error on every state push, and a hundred tabs log thousands.
  emitter.setAudioMuted = vi.fn()
  emitter.isCurrentlyAudible = vi.fn(() => false)
  emitter.on('-run-dialog', () => {})
  return emitter
}

vi.mock('electron', () => ({
  nativeTheme: { shouldUseDarkColors: false },
  WebContentsView: vi.fn().mockImplementation(function (this: RecordedView) {
    this.webContents = makeFakeWebContents()
    this.setBounds = vi.fn()
    this.setVisible = vi.fn()
    this.setBackgroundColor = vi.fn()
    this.name = `view-${String(createdViews.length)}`
    createdViews.push(this)
  })
}))

// Only a cache-served origin moves a tab to a session of its own (tabs.test.ts mocks the registry the same way).
const { served } = vi.hoisted(() => ({ served: new Set<string>() }))
vi.mock('../../../loader/electron/serve.js', () => ({
  isOriginServedFromCacheSync: (origin: string) => served.has(origin)
}))

const { TabManager } = await import('../tabs.js')

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
  createdViews.length = 0
  served.clear()
  logged = vi.spyOn(console, 'error')
})

afterEach(() => {
  // A tab that logs here is wired against a stand-in missing something a page has, and every log costs a stack trace.
  expect(logged.mock.calls).toEqual([])
  logged.mockRestore()
})

const AREA = { x: 0, y: 100, width: 1000, height: 600 }

interface Rig {
  manager: InstanceType<typeof TabManager>
  children: unknown[]
  contentView: { children: unknown[], addChildView: ReturnType<typeof vi.fn>, removeChildView: ReturnType<typeof vi.fn> }
  area: { current: typeof AREA }
  backdrop: { view: { name: string, setBounds: ReturnType<typeof vi.fn>, setVisible: ReturnType<typeof vi.fn> }, update: ReturnType<typeof vi.fn> }
  fullscreen: (id: string, entered: boolean) => void
  /** `HtmlFullscreen.tabId` itself (../fullscreen.ts), read the same way window.ts does: the one
   * place this rig's `fullscreen()` helper and `manager`'s own layout both ultimately read from. */
  fullscreenTabId: () => string | null
  onEmpty: ReturnType<typeof vi.fn>
}

function rig (ctx: SubsystemContext = {} as SubsystemContext): Rig {
  const children: unknown[] = []
  // Electron 44's own `View`: re-adding a child already there reorders it to
  // the top instead of appending a duplicate; a fresh one goes at `index`,
  // the end by default (see pane-host.test.ts's identical fake).
  const contentView = {
    children,
    addChildView: vi.fn((view: unknown, index?: number) => {
      const at = children.indexOf(view)
      if (at !== -1) children.splice(at, 1)
      if (at !== -1 || index === undefined) children.push(view)
      else children.splice(Math.min(index, children.length), 0, view)
    }),
    removeChildView: vi.fn((view: unknown) => { const at = children.indexOf(view); if (at !== -1) children.splice(at, 1) })
  }
  const area = { current: AREA }
  const backdrop = { view: { name: 'backdrop', setBounds: vi.fn(), setVisible: vi.fn() }, update: vi.fn() }
  const onEmpty = vi.fn()
  let manager!: InstanceType<typeof TabManager>
  // Wired the same way window.ts wires HtmlFullscreen and TabManager together,
  // so this rig cannot drift from what the shell really does.
  const htmlFullscreen = new HtmlFullscreen({
    relayout: () => { manager.layout() },
    exitTab: () => {},
    leaveWindowFullscreen: () => {},
    showNotice: () => {},
    hideNotice: () => {}
  })
  manager = new TabManager(contentView as never, () => area.current, onEmpty, 'http://localhost:5999/newtab/', ctx, {
    window: { isDestroyed: () => false } as never,
    htmlFullscreenChanged: (id, entered) => { htmlFullscreen.changed(id, entered, manager.getState().activeTabId) },
    fullscreenTabId: () => htmlFullscreen.tabId,
    backdrop: backdrop as never
  })
  manager.onStateChange((state) => { htmlFullscreen.tabsChanged(state.activeTabId, (id) => state.tabs.some((tab) => tab.id === id)) })
  return {
    manager,
    children,
    contentView,
    area,
    backdrop,
    onEmpty,
    fullscreen: (id, entered) => { (manager as unknown as { viewHost: { htmlFullscreenChanged: (id: string, entered: boolean) => void } }).viewHost.htmlFullscreenChanged(id, entered) },
    fullscreenTabId: () => htmlFullscreen.tabId
  }
}

const ids = (manager: InstanceType<typeof TabManager>): string[] => manager.getState().tabs.map((tab) => tab.id)
const names = (children: unknown[]): string[] => children.map((child) => (child as { name: string }).name)
const boundsOf = (view: RecordedView): unknown => view.setBounds.mock.calls.at(-1)?.[0]

describe('two tabs in a split', () => {
  it('are both on screen, each in its pane, with the backdrop under them', () => {
    const { manager, children, backdrop } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')

    expect(manager.splits.split(a, b, 'right')).toBe(true)

    const [viewA, viewB] = createdViews as [RecordedView, RecordedView]
    expect(names(children)).toEqual(['backdrop', viewA.name, viewB.name])
    const room = AREA.width - GAP
    // The panes meet the edges of their area; only the gap between them shows the backdrop.
    expect(boundsOf(viewA)).toEqual({ x: 0, y: AREA.y, width: room / 2, height: AREA.height })
    expect(boundsOf(viewB)).toEqual({ x: room / 2 + GAP, y: AREA.y, width: room / 2, height: AREA.height })
    expect(backdrop.view.setBounds).toHaveBeenLastCalledWith(AREA)
    expect(backdrop.update).toHaveBeenLastCalledWith(expect.objectContaining({ orientation: 'row' }))
    // What it is told to draw holds the divider and the drop place, and no ring round a pane.
    expect(Object.keys(backdrop.update.mock.lastCall?.[0] as object).sort()).toEqual(['area', 'divider', 'orientation', 'placeholder'])
    expect(manager.getState().activeTabId).toBe(b)
  })

  it('never detaches the pane already on screen just because the backdrop is appearing beside it', () => {
    // The first split: `b` is already shown alone (createTab activated it)
    // when the split adds the backdrop and `a` beside it. A stray
    // removeChildView on `b` here would be the exact bug that left a first
    // split's surviving pane briefly unpainted.
    const { manager, contentView } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const viewB = createdViews[1] as RecordedView
    contentView.removeChildView.mockClear()

    manager.splits.split(a, b, 'right')

    expect(contentView.removeChildView).not.toHaveBeenCalledWith(viewB)
  })

  it('sit side by side in the strip, and each knows the other', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const c = manager.createTab('https://c.example/')

    manager.splits.split(a, c, 'left')

    expect(ids(manager)).toEqual([c, a, b])
    const withs = Object.fromEntries(manager.getState().tabs.map((tab) => [tab.id, tab.splitWith]))
    expect(withs).toEqual({ [c]: a, [a]: c, [b]: null })
  })

  it('leave the screen when another tab is chosen, and come back together', () => {
    const { manager, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const c = manager.createTab('https://c.example/')
    manager.splits.split(a, b, 'right')

    manager.activateTab(c)
    expect(names(children)).toEqual([(createdViews[2] as RecordedView).name])
    manager.activateTab(a)

    expect(names(children)).toEqual(['backdrop', (createdViews[0] as RecordedView).name, (createdViews[1] as RecordedView).name])
    expect(manager.getState().activeTabId).toBe(a)
  })

  it('change which one the person is in without touching the views', () => {
    const { manager, backdrop } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    const [viewA] = createdViews as [RecordedView]
    const calls = viewA.setBounds.mock.calls.length
    const drawn = backdrop.update.mock.lastCall?.[0]

    manager.activateTab(a)

    expect(manager.getState().activeTabId).toBe(a)
    expect(backdrop.update).toHaveBeenLastCalledWith(drawn)
    expect(viewA.setBounds.mock.calls.length).toBe(calls + 1)
    expect((manager as unknown as { panes: { shown: Map<string, unknown> } }).panes.shown.size).toBe(2)
  })

  it('make the pane the person presses in the one they are in, but never a tab that is not beside it', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const c = manager.createTab('https://c.example/')
    manager.splits.split(a, b, 'right')
    const viewA = createdViews[0] as RecordedView
    const viewC = createdViews[2] as RecordedView

    viewA.webContents.emit('input-event', {}, { type: 'mouseDown' })
    expect(manager.getState().activeTabId).toBe(a)
    viewA.webContents.emit('input-event', {}, { type: 'mouseMove' })
    viewC.webContents.emit('input-event', {}, { type: 'mouseDown' })

    expect(manager.getState().activeTabId).toBe(a)
    expect(c).not.toBe(a)
  })

  it('leave the other alone and full-size when one is closed', () => {
    const { manager, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    manager.closeTab(b)

    expect(ids(manager)).toEqual([a])
    expect(manager.getState().tabs[0]?.splitWith).toBeNull()
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
    expect(boundsOf(createdViews[0] as RecordedView)).toEqual(AREA)
  })

  it('come apart on request, staying open side by side in the strip', () => {
    const { manager, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    manager.splits.separate(a)

    expect(ids(manager)).toEqual([a, b])
    expect(manager.getState().tabs.map((tab) => tab.splitWith)).toEqual([null, null])
    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])
  })

  it('are shown as one page when the window is too small for two', () => {
    const { manager, area, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    area.current = { x: 0, y: 100, width: 400, height: 600 }
    manager.layout()

    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])
    expect(boundsOf(createdViews[1] as RecordedView)).toEqual(area.current)
    expect(manager.getState().tabs.map((tab) => tab.splitWith)).toEqual([b, a])
  })

  it('give the whole area to a page that goes fullscreen, and take it back when it leaves', () => {
    const { manager, children, fullscreen } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    manager.activateTab(a)
    fullscreen(a, true)
    manager.layout()
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
    expect(boundsOf(createdViews[0] as RecordedView)).toEqual(AREA)

    fullscreen(a, false)
    manager.layout()
    expect(names(children)).toEqual(['backdrop', (createdViews[0] as RecordedView).name, (createdViews[1] as RecordedView).name])
  })

  it('move along the strip together', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const c = manager.createTab('https://c.example/')
    const d = manager.createTab('https://d.example/')
    manager.splits.split(a, b, 'right')

    manager.moveTab(b, 2)

    expect(ids(manager)).toEqual([c, d, a, b])
    manager.moveTab(a, 0)
    expect(ids(manager)).toEqual([a, b, c, d])
  })

  it('are broken up when one is handed to another window', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    const taken = manager.takeTab(b)

    expect(taken).not.toBeNull()
    expect(manager.getState().tabs.map((tab) => tab.splitWith)).toEqual([null])
  })

  it('swap panes, and turn from side by side to stacked', () => {
    const { manager, backdrop } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')

    manager.splits.swap(a)
    expect(ids(manager)).toEqual([b, a])
    manager.splits.rotate(a)

    expect(backdrop.update).toHaveBeenLastCalledWith(expect.objectContaining({ orientation: 'column' }))
    expect(boundsOf(createdViews[1] as RecordedView)).toMatchObject({ x: 0, width: AREA.width })
  })

  it('are resized by the divider, within limits, and put back to half', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    const viewA = createdViews[0] as RecordedView

    manager.splits.setRatio(a, 0.3)
    expect((boundsOf(viewA) as { width: number }).width).toBe(Math.round((AREA.width - GAP) * 0.3))
    manager.splits.setRatio(a, 0.01)
    expect((boundsOf(viewA) as { width: number }).width).toBe(Math.round((AREA.width - GAP) * 0.2))
    manager.splits.resetRatio(a)
    expect((boundsOf(viewA) as { width: number }).width).toBe((AREA.width - GAP) / 2)
  })

  it('toggle: join with the next tab, a new one when there is none, and break up again', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')

    manager.splits.toggle(a)
    expect(manager.getState().tabs.map((tab) => tab.splitWith)).toEqual([b, a])
    expect(manager.getState().activeTabId).toBe(a)
    manager.splits.toggle(a)
    expect(manager.getState().tabs.map((tab) => tab.splitWith)).toEqual([null, null])

    manager.closeTab(a)
    manager.splits.toggle(b)
    expect(manager.getState().tabs).toHaveLength(2)
    expect(manager.getState().tabs.every((tab) => tab.splitWith !== null)).toBe(true)
  })

  it('put the keyboard in the dropped tab\'s page, the pane the person is now in', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')

    manager.splits.split(a, b, 'right')

    expect((createdViews[1] as RecordedView).webContents.focus).toHaveBeenCalledTimes(1)
    expect((createdViews[0] as RecordedView).webContents.focus).not.toHaveBeenCalled()
  })

  it('go to the other pane on request', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    for (const view of createdViews as RecordedView[]) view.webContents.focus.mockClear()

    expect(manager.splits.focusOther(b)).toBe(true)
    expect(manager.getState().activeTabId).toBe(a)
    expect((createdViews[0] as RecordedView).webContents.focus).toHaveBeenCalledTimes(1)
    expect((createdViews[1] as RecordedView).webContents.focus).not.toHaveBeenCalled()
    expect(manager.splits.focusOther('tab-not-here')).toBe(false)
  })
})

describe('a pane whose tab moves to another session', () => {
  it('has its new view in the old one\'s place among the window\'s views, and its partner untouched', () => {
    served.add('https://app.example')
    const { manager, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    const [viewA, viewB] = createdViews as [RecordedView, RecordedView]
    expect(names(children)).toEqual(['backdrop', viewA.name, viewB.name])

    manager.navigate(a, 'https://app.example/')

    const swapped = createdViews[2] as RecordedView
    expect(names(children)).toEqual(['backdrop', swapped.name, viewB.name])
    expect(boundsOf(swapped)).toEqual(boundsOf(viewA))
    expect(viewB.webContents.close).not.toHaveBeenCalled()
  })

  it('does the same for the pane that is not the one the person is in', () => {
    served.add('https://app.example')
    const { manager, children } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    const [viewA, viewB] = createdViews as [RecordedView, RecordedView]
    expect(manager.getState().activeTabId).toBe(b)

    manager.navigate(a, 'https://app.example/')
    manager.navigate(b, 'https://app.example/')

    const [, , swappedA, swappedB] = createdViews as [RecordedView, RecordedView, RecordedView, RecordedView]
    expect(names(children)).toEqual(['backdrop', swappedA.name, swappedB.name])
    expect(boundsOf(swappedB)).toEqual(boundsOf(viewB))
    // Off the window, and kept for the tab's return rather than closed.
    expect(viewA.webContents.loadURL).toHaveBeenLastCalledWith('about:blank')
  })
})

describe('a tab dragged over the page', () => {
  it('shrinks the page to the pane it would keep and marks the pane the dropped tab would take, with the gap between them, then goes back', () => {
    const { manager, backdrop, children } = rig()
    const a = manager.createTab('https://a.example/')
    manager.createTab('https://b.example/')
    manager.activateTab(a)

    manager.splits.setPreview('left')

    const room = AREA.width - GAP
    expect(boundsOf(createdViews[0] as RecordedView)).toEqual({ x: room / 2 + GAP, y: AREA.y, width: room / 2, height: AREA.height })
    expect(backdrop.update).toHaveBeenLastCalledWith(expect.objectContaining({ placeholder: { x: 0, y: AREA.y, width: room / 2, height: AREA.height }, divider: null }))
    expect(names(children)[0]).toBe('backdrop')

    manager.splits.setPreview(null)

    expect(boundsOf(createdViews[0] as RecordedView)).toEqual(AREA)
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
  })

  it('shows no preview where the drop would not split, so the page stays whole in an area too small for two panes', () => {
    const { manager, backdrop, area, children } = rig()
    const a = manager.createTab('https://a.example/')
    manager.createTab('https://b.example/')
    manager.activateTab(a)
    area.current = { x: 0, y: 100, width: 400, height: 600 }
    backdrop.update.mockClear()

    manager.splits.setPreview('left')

    expect(boundsOf(createdViews[0] as RecordedView)).toEqual(area.current)
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
    expect(backdrop.update).not.toHaveBeenCalled()
  })

  it('splits when it is dropped, the dropped tab on the side it was dropped', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.activateTab(a)
    manager.splits.setPreview('left')

    manager.splits.split(a, b, 'left')

    expect(ids(manager)).toEqual([b, a])
    expect(manager.splits.previewing).toBe(false)
    expect(manager.getState().activeTabId).toBe(b)
  })
})

describe('splitting is refused', () => {
  it('for a tab with itself, or one that is not there', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    expect(manager.splits.split(a, a, 'right')).toBe(false)
    expect(manager.splits.split(a, 'tab-nope', 'right')).toBe(false)
  })
})

describe('the tab beside one that closes or leaves', () => {
  it('has the whole area when the one in front closes and when it is handed on', () => {
    for (const leave of [(m: ReturnType<typeof rig>['manager'], id: string) => { m.closeTab(id) }, (m: ReturnType<typeof rig>['manager'], id: string) => { m.takeTab(id) }]) {
      createdViews.length = 0
      const { manager, children } = rig()
      const a = manager.createTab('https://a.example/')
      const b = manager.createTab('https://b.example/')
      manager.splits.split(a, b, 'right')
      manager.activateTab(a)

      leave(manager, b)

      expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
      expect(boundsOf(createdViews[0] as RecordedView)).toEqual(AREA)
    }
  })

  it('is reported once as the last tab going, however soon the closed view says so', () => {
    const { manager, onEmpty } = rig()
    manager.closeTab(manager.createTab('https://a.example/'))
    expect(onEmpty).toHaveBeenCalledTimes(1)
  })
})

describe('a page that holds the window', () => {
  it('lets go of it when its tab closes, so the next tab is shown', () => {
    const { manager, children, fullscreen } = rig()
    manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    fullscreen(b, true)

    manager.closeTab(b)
    manager.layout()

    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])
    manager.createTab('https://c.example/')
    expect(names(children)).toEqual([(createdViews[2] as RecordedView).name])
  })

  it('is not given it when its tab is not the one in front', () => {
    const { manager, children, fullscreen } = rig()
    const a = manager.createTab('https://a.example/')
    manager.createTab('https://b.example/')

    fullscreen(a, true)
    manager.layout()
    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])

    fullscreen(a, false)
    manager.layout()
    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])
  })

  it('agrees with HtmlFullscreen once told, and never shows a stale fullscreen tab', () => {
    const { manager, children, fullscreen, fullscreenTabId } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.activateTab(a)
    fullscreen(a, true)
    expect(fullscreenTabId()).toBe(a)
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])

    manager.activateTab(b)

    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])
    expect(fullscreenTabId()).toBeNull()
  })

  it('never shows a tab full-screen once it stops being the tab in front, even before HtmlFullscreen is told', () => {
    // No onStateChange wiring here, unlike rig(): this manager's plan has to
    // stay right on its own the moment activeId moves, since nothing ever
    // calls HtmlFullscreen.tabsChanged() to correct it for this test.
    const children: unknown[] = []
    const contentView = {
      addChildView: vi.fn((view: unknown) => { children.push(view) }),
      removeChildView: vi.fn((view: unknown) => { const at = children.indexOf(view); if (at !== -1) children.splice(at, 1) })
    }
    const htmlFullscreen = new HtmlFullscreen({ relayout: vi.fn(), exitTab: vi.fn(), leaveWindowFullscreen: vi.fn(), showNotice: vi.fn(), hideNotice: vi.fn() })
    const manager = new TabManager(contentView as never, () => AREA, vi.fn(), 'http://localhost:5999/newtab/', {} as SubsystemContext, {
      window: { isDestroyed: () => false } as never,
      htmlFullscreenChanged: vi.fn(),
      fullscreenTabId: () => htmlFullscreen.tabId
    })
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.activateTab(a)
    htmlFullscreen.changed(a, true, a)
    manager.layout()
    expect(names(children)).toEqual([(createdViews[0] as RecordedView).name])

    manager.activateTab(b)

    expect(htmlFullscreen.tabId).toBe(a)
    expect(names(children)).toEqual([(createdViews[1] as RecordedView).name])
  })
})

describe('a joined pair in the strip', () => {
  it('is passed by a tab moved into it, on the side the tab came from', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    const c = manager.createTab('https://c.example/')
    const d = manager.createTab('https://d.example/')
    manager.splits.split(a, b, 'right')

    manager.moveTab(c, 1)
    expect(ids(manager)).toEqual([c, a, b, d])
    manager.moveTab(c, 1)
    expect(ids(manager)).toEqual([a, b, c, d])
  })

  it('is passed by a tab that arrives from another window at a place inside it', () => {
    const { manager } = rig()
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.splits.split(a, b, 'right')
    const other = rig().manager
    const arriving = other.createTab('https://x.example/')
    const record = other.takeTab(arriving)

    manager.giveTab(arriving, record as NonNullable<typeof record>, 1)

    expect(ids(manager)).toEqual([a, b, arriving])
  })
})

describe('a split asked for in a full window', () => {
  it('leaves every existing pair alone rather than pairing with the tab in front', () => {
    const { manager } = rig()
    const tabs = Array.from({ length: 100 }, (_, n) => manager.createTab(`https://t${String(n)}.example/`))
    manager.splits.split(tabs[98] as string, tabs[99] as string, 'right')
    const openInSplit = (manager as unknown as { viewHost: { openInSplit: (id: string, url: string) => void } }).viewHost.openInSplit
    openInSplit(tabs[0] as string, 'https://more.example/')
    const withs = Object.fromEntries(manager.getState().tabs.map((tab) => [tab.id, tab.splitWith]))
    expect(withs[tabs[99] as string]).toBe(tabs[98])
    expect(withs[tabs[0] as string]).toBeNull()
  })
})

describe('a press in the other pane', () => {
  it('brings that tab in front the way a strip click does, so what waits for the tab is told', async () => {
    const { TabLifecycle } = await import('../tab-lifecycle.js')
    const lifecycle = new TabLifecycle()
    const activated: unknown[] = []
    lifecycle.subscribe({ tabActivated: (contents) => { activated.push(contents) } })
    const contentView = { children: [] as unknown[], addChildView: vi.fn(), removeChildView: vi.fn() }
    const manager = new TabManager(contentView as never, () => AREA, vi.fn(), 'http://localhost:5999/newtab/', {} as SubsystemContext, {
      window: { isDestroyed: () => false } as never,
      tabLifecycle: lifecycle
    } as never)
    const a = manager.createTab('https://a.example/')
    const b = manager.createTab('https://b.example/')
    manager.activateTab(a)
    expect(manager.splits.split(a, b, 'right')).toBe(true)
    const other = manager.getState().activeTabId === a ? b : a
    activated.length = 0
    ;(manager as unknown as { viewHost: { paneClicked: (id: string) => void } }).viewHost.paneClicked(other)
    expect(manager.getState().activeTabId).toBe(other)
    expect(activated).toEqual([(createdViews[other === a ? 0 : 1] as unknown as { webContents: unknown }).webContents])
  })
})

