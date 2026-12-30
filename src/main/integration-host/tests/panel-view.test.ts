import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow, Session, WebContents } from 'electron'
import { placedPanelOf } from '../hid-panel-route.js'
import { isIntegrationHost } from '../host-view.js'
import { closePanelsOf, createPanelView, panelViewsOf, restackPanelViews } from '../panel-view.js'
import type { PanelClosedReason, PanelViewSpec } from '../panel-view.js'

const URL_OF_RUNNER = 'https://node.example/runner/index.html'

interface FakeContents {
  readonly options: { webPreferences: Record<string, unknown> }
  readonly listeners: Map<string, Array<(...args: unknown[]) => void>>
  url: string
  destroyed: boolean
  closed: number
  navigationLocked: boolean
}
interface FakeView {
  readonly webContents: FakeContents
  bounds: unknown
  visible: boolean
  setBounds: (bounds: unknown) => void
  setVisible: (visible: boolean) => void
}

const electron = vi.hoisted(() => ({ views: [] as unknown[], loadUrl: vi.fn(), confined: vi.fn(), locked: [] as unknown[] }))

vi.mock('electron', () => ({
  WebContentsView: class {
    readonly webContents: unknown
    bounds: unknown = null
    visible = true
    constructor (options: { webPreferences: Record<string, unknown> }) {
      const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
      const contents: FakeContents & Record<string, unknown> = {
        options, listeners, url: '', destroyed: false, closed: 0, navigationLocked: false,
        loadURL: async (url: string) => { await electron.loadUrl(url, contents) },
        getURL: () => contents.url,
        setAudioMuted: () => {},
        setWebRTCIPHandlingPolicy: () => {},
        isDestroyed: () => contents.destroyed,
        close: () => { contents.closed += 1; contents.destroyed = true; listeners.get('destroyed')?.forEach((listener) => { listener() }) },
        once: (event: string, listener: () => void) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) },
        on: (event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) }
      }
      this.webContents = contents
      electron.views.push(this)
    }

    setBounds (bounds: unknown): void { this.bounds = bounds }
    setVisible (visible: boolean): void { this.visible = visible }
  }
}))
vi.mock('../../sessions/integration-hid.js', () => ({ integrationSessionPrincipal: () => 'integration:held' }))
vi.mock('../host-session.js', () => ({ assertHostConfined: async (...args: unknown[]) => { await electron.confined(...args) } }))
vi.mock('../../shell/lock-navigation.js', () => ({ lockNavigation: (contents: FakeContents) => { contents.navigationLocked = true; electron.locked.push(contents) } }))
vi.mock('../../shell/attach-view.js', () => ({
  attachShown: (parent: { addChildView: (view: unknown) => void }, view: FakeView) => { parent.addChildView(view); view.setVisible(true) }
}))

class FakeWindow {
  children: unknown[] = []
  destroyed = false
  size: [number, number] = [1200, 800]
  readonly handlers = new Map<string, Array<() => void>>()
  adds = 0
  readonly contentView = {
    children: [] as unknown[],
    addChildView: (view: unknown): void => { this.adds += 1; this.children = [...this.children.filter((child) => child !== view), view]; this.contentView.children = this.children },
    removeChildView: (view: unknown): void => { this.children = this.children.filter((child) => child !== view); this.contentView.children = this.children }
  }

  getContentSize (): [number, number] { return this.size }
  isDestroyed (): boolean { return this.destroyed }
  once (event: string, listener: () => void): void { this.handlers.set(event, [...(this.handlers.get(event) ?? []), listener]) }
  removeListener (event: string, listener: () => void): void { this.handlers.set(event, (this.handlers.get(event) ?? []).filter((each) => each !== listener)) }
  emit (event: string): void { for (const listener of this.handlers.get(event) ?? []) listener() }
}

const lastView = (): FakeView => electron.views[electron.views.length - 1] as FakeView

function opened (over: Partial<PanelViewSpec> = {}, window = new FakeWindow()): { window: FakeWindow, spec: PanelViewSpec, closed: PanelClosedReason[] } {
  const closed: PanelClosedReason[] = []
  const spec: PanelViewSpec = {
    session: { name: 'host session' } as unknown as Session,
    tunnelOf: () => 'held',
    url: URL_OF_RUNNER,
    parent: window as unknown as BaseWindow,
    placement: () => ({ x: 100, y: 80, width: 600, height: 400 }),
    onClosed: (reason) => { closed.push(reason) },
    ...over
  }
  return { window, spec, closed }
}

beforeEach(() => {
  electron.views.length = 0
  electron.locked.length = 0
  electron.loadUrl.mockReset()
  electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { contents.url = url })
  electron.confined.mockReset()
  electron.confined.mockResolvedValue(undefined)
})

describe('a panel of an integration', () => {
  it('is a view of the host\'s session, sandboxed and isolated, with no preload, no dialog and no node', async () => {
    const { spec } = opened()
    await createPanelView(spec)
    const { webPreferences } = lastView().webContents.options
    expect(webPreferences).toMatchObject({ session: spec.session, sandbox: true, contextIsolation: true, nodeIntegration: false, disableDialogs: true })
    expect(webPreferences).not.toHaveProperty('preload')
    expect(webPreferences['webviewTag']).toBe(false)
    expect(webPreferences).not.toHaveProperty('offscreen')
  })

  it('gets the preload and launch arguments a caller names, and its hook runs on the contents before they load anything', async () => {
    const order: string[] = []
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { order.push(`load ${contents.navigationLocked ? 'locked' : 'open'}`); contents.url = url })
    electron.confined.mockImplementation(async () => { order.push('confined') })
    const hooked: unknown[] = []
    const { spec } = opened({ preload: { path: '/app/out/preload/panel.js', arguments: ['--a=1'], beforeLoad: (contents) => { order.push('hook'); hooked.push(contents) } } })
    await createPanelView(spec)
    expect(lastView().webContents.options.webPreferences).toMatchObject({ preload: '/app/out/preload/panel.js', additionalArguments: ['--a=1'], sandbox: true, contextIsolation: true, nodeIntegration: false })
    expect(order).toEqual(['hook', 'confined', 'load locked'])
    expect(hooked).toEqual([lastView().webContents])
  })

  it('may hold a <webview> only when its owner says the integration may show sites', async () => {
    const { spec } = opened({ showsSites: true })
    await createPanelView(spec)
    expect(lastView().webContents.options.webPreferences).toMatchObject({ webviewTag: true, sandbox: true, contextIsolation: true, nodeIntegration: false })
  })

  it('is recorded as an integration host before it loads anything, so no count of a site\'s pages holds it', async () => {
    let markedAtLoad = false
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { markedAtLoad = isIntegrationHost(contents as unknown as WebContents); contents.url = url })
    const { spec } = opened()
    const panel = await createPanelView(spec)
    expect(markedAtLoad).toBe(true)
    expect(isIntegrationHost(panel.webContents)).toBe(true)
  })

  it('cannot navigate or open a window: the lock is on before the first load, and the session was checked as confined first', async () => {
    const order: string[] = []
    electron.confined.mockImplementation(async () => { order.push('confined') })
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { order.push(`load ${contents.navigationLocked ? 'locked' : 'open'}`); contents.url = url })
    await createPanelView(opened().spec)
    expect(order).toEqual(['confined', 'load locked'])
    expect(electron.confined).toHaveBeenCalledWith(expect.objectContaining({ name: 'host session' }), expect.any(Function))
  })

  it('is attached over the window at its placement, once the page has loaded', async () => {
    const { spec, window } = opened()
    const attachedAtLoad: number[] = []
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { attachedAtLoad.push(window.children.length); contents.url = url })
    const panel = await createPanelView(spec)
    expect(attachedAtLoad).toEqual([0])
    expect(window.children).toEqual([lastView()])
    expect(lastView().bounds).toEqual({ x: 100, y: 80, width: 600, height: 400 })
    expect(lastView().visible).toBe(true)
    expect(panel.isOpen()).toBe(true)
  })

  it('follows its placement when it moves, without being attached again', async () => {
    let rect = { x: 100, y: 80, width: 600, height: 400 }
    const { spec, window } = opened({ placement: () => rect })
    const panel = await createPanelView(spec)
    rect = { x: 50, y: 60, width: 700, height: 500 }
    expect(panel.reposition()).toBe(true)
    expect(lastView().bounds).toEqual(rect)
    expect(window.adds).toBe(1)
  })

  it('is hidden, not drawn, while its placement is not a rectangle inside the window, and shown again when it is', async () => {
    let rect: unknown = { x: 100, y: 80, width: 600, height: 400 }
    const { spec, window } = opened({ placement: () => rect as never })
    const panel = await createPanelView(spec)
    for (const bad of [null, { x: -5, y: 80, width: 600, height: 400 }, { x: 100, y: 80, width: 1200, height: 400 }, { x: 100.5, y: 80, width: 600, height: 400 }, { x: 0, y: 0, width: 10, height: 10 }]) {
      rect = bad
      expect(panel.reposition()).toBe(false)
      expect(lastView().visible).toBe(false)
    }
    rect = { x: 10, y: 10, width: 300, height: 300 }
    expect(panel.reposition()).toBe(true)
    expect(lastView().visible).toBe(true)
    expect(lastView().bounds).toEqual(rect)
    expect(window.adds).toBe(1)
  })

  it('is not drawn at all when the first placement is wrong, and a placement that throws counts as wrong', async () => {
    const first = opened({ placement: () => ({ x: 0, y: 0, width: 5000, height: 5000 }) })
    await createPanelView(first.spec)
    expect(first.window.children).toEqual([])
    const second = opened({ placement: () => { throw new Error('no sheet') } })
    const panel = await createPanelView(second.spec)
    expect(second.window.children).toEqual([])
    expect(panel.reposition()).toBe(false)
  })

  it('is checked against the window as it is now: a window that shrank refuses what fitted', async () => {
    const { spec, window } = opened()
    const panel = await createPanelView(spec)
    window.size = [500, 400]
    expect(panel.reposition()).toBe(false)
    expect(lastView().visible).toBe(false)
  })

  it('ends once on close: out of the window, its contents closed, the owner told', async () => {
    const { spec, window, closed } = opened()
    const panel = await createPanelView(spec)
    panel.close()
    panel.close()
    expect(window.children).toEqual([])
    expect(lastView().webContents.closed).toBe(1)
    expect(closed).toEqual(['closed'])
    expect(panel.isOpen()).toBe(false)
    expect(panel.reposition()).toBe(false)
  })

  it('ends when its window closes, and when its own renderer goes away', async () => {
    const first = opened()
    await createPanelView(first.spec)
    first.window.destroyed = true
    first.window.emit('closed')
    expect(first.closed).toEqual(['parent-gone'])
    expect(lastView().webContents.closed).toBe(1)

    const second = opened()
    const panel = await createPanelView(second.spec)
    lastView().webContents.destroyed = true
    lastView().webContents.listeners.get('destroyed')?.forEach((listener) => { listener() })
    expect(second.closed).toEqual(['gone'])
    expect(panel.isOpen()).toBe(false)
    expect(second.window.children).toEqual([])
  })

  it('ends when its renderer crashes, which fires no destroyed event, and takes its view out of the window', async () => {
    const { spec, window, closed } = opened()
    const panel = await createPanelView(spec)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    lastView().webContents.listeners.get('render-process-gone')?.forEach((listener) => { listener({}, { reason: 'crashed', exitCode: 11 }) })
    quiet.mockRestore()
    expect(closed).toEqual(['gone'])
    expect(panel.isOpen()).toBe(false)
    expect(window.children).toEqual([])
  })

  it('is not left listening to a window it has left', async () => {
    const { spec, window } = opened()
    const panel = await createPanelView(spec)
    panel.close()
    expect(window.handlers.get('closed')).toEqual([])
  })

  it('is lifted above the other views of the window by a restack, and only while it is open and shown', async () => {
    const { spec, window } = opened()
    const panel = await createPanelView(spec)
    window.contentView.addChildView({ other: true })
    expect(window.children[window.children.length - 1]).not.toBe(lastView())
    restackPanelViews(window as unknown as BaseWindow)
    expect(window.children[window.children.length - 1]).toBe(lastView())
    panel.close()
    const adds = window.adds
    restackPanelViews(window as unknown as BaseWindow)
    expect(window.adds).toBe(adds)
  })

  it('tells its window when it joins, once, and counts as open until it ends', async () => {
    const { spec, window } = opened()
    const mounted = vi.fn(() => { window.contentView.addChildView({ question: true }) })
    const panels = panelViewsOf(window as unknown as BaseWindow, mounted)
    expect(panels.isOpen()).toBe(false)
    const panel = await createPanelView(spec)
    expect(mounted).toHaveBeenCalledOnce()
    expect(window.children[window.children.length - 1]).toEqual({ question: true })
    expect(panels.isOpen()).toBe(true)
    panel.reposition()
    expect(mounted).toHaveBeenCalledOnce()
    panel.close()
    expect(panels.isOpen()).toBe(false)
  })

  it('is left out of the window\'s restack when its owner stacks it, and still lifts when the owner asks', async () => {
    const { spec, window } = opened({ stackedByOwner: true })
    const panel = await createPanelView(spec)
    window.contentView.addChildView({ other: true })
    restackPanelViews(window as unknown as BaseWindow)
    expect(window.children[window.children.length - 1]).not.toBe(lastView())
    panel.restack()
    expect(window.children[window.children.length - 1]).toBe(lastView())
  })

  it('does not open at all when the session is not confined: nothing is loaded and the view is gone', async () => {
    electron.confined.mockRejectedValue(new Error('a host session is not confined to the discard port'))
    const { spec, window, closed } = opened()
    await expect(createPanelView(spec)).rejects.toThrow('not confined')
    expect(electron.loadUrl).not.toHaveBeenCalled()
    expect(lastView().webContents.closed).toBe(1)
    expect(window.children).toEqual([])
    expect(closed).toEqual([])
  })

  it('does not open when the page settles anywhere but where it was asked to, or the load fails', async () => {
    electron.loadUrl.mockImplementation(async (_url: string, contents: FakeContents) => { contents.url = 'https://elsewhere.example/' })
    const { spec, closed } = opened()
    await expect(createPanelView(spec)).rejects.toThrow('did not settle')
    expect(lastView().webContents.closed).toBe(1)
    electron.loadUrl.mockRejectedValue(new Error('ERR_ABORTED'))
    await expect(createPanelView(opened().spec)).rejects.toThrow('ERR_ABORTED')
    expect(lastView().webContents.closed).toBe(1)
    expect(closed).toEqual([])
  })

  it('does not open in a window that closed while it loaded', async () => {
    const { spec, window } = opened()
    electron.loadUrl.mockImplementation(async (url: string, contents: FakeContents) => { contents.url = url; window.destroyed = true })
    await expect(createPanelView(spec)).rejects.toThrow('is gone')
    expect(lastView().webContents.closed).toBe(1)
  })

  it('goes on closing when its owner throws', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { spec, window } = opened({ onClosed: () => { throw new Error('owner failed') } })
    const panel = await createPanelView(spec)
    expect(() => { panel.close() }).not.toThrow()
    expect(window.children).toEqual([])
    error.mockRestore()
  })
})

describe('the camera of a panel', () => {
  const entryOf = (panel: { webContents: unknown }): ReturnType<typeof placedPanelOf> => placedPanelOf(panel.webContents as WebContents, true)

  it('is served only to a panel whose owner takes it, and only while the panel is placed and shown', async () => {
    const plain = await createPanelView(opened().spec)
    expect(entryOf(plain)).toBeUndefined()
    const told: boolean[] = []
    let rect: unknown = { x: 100, y: 80, width: 600, height: 400 }
    const panel = await createPanelView(opened({ camera: (on) => { told.push(on) }, placement: () => rect as never }).spec)
    expect(entryOf(panel)?.cameraOn).toBeTypeOf('function')
    rect = { x: 0, y: 0, width: 10, height: 10 }
    // Hidden with the camera off: only what is placed is served.
    expect(panel.reposition()).toBe(false)
    expect(panel.isOpen()).toBe(true)
    expect(entryOf(panel)).toBeUndefined()
    expect(told).toEqual([])
  })

  it('tells its owner once that the camera is on when the browser answers the request, and that it is off when the panel closes', async () => {
    const told: boolean[] = []
    const panel = await createPanelView(opened({ camera: (on) => { told.push(on) } }).spec)
    entryOf(panel)?.cameraOn?.()
    entryOf(panel)?.cameraOn?.()
    expect(told).toEqual([true])
    panel.close()
    expect(told).toEqual([true, false])
    panel.close()
    expect(told).toEqual([true, false])
  })

  it('says nothing when the panel ends with the camera never on, and is not served after it ends', async () => {
    const told: boolean[] = []
    const panel = await createPanelView(opened({ camera: (on) => { told.push(on) } }).spec)
    panel.close()
    expect(told).toEqual([])
    expect(entryOf(panel)).toBeUndefined()
  })

  it('ends when it is hidden while the camera is on, and tells its owner that it is gone and the camera off', async () => {
    const told: boolean[] = []
    let rect: unknown = { x: 100, y: 80, width: 600, height: 400 }
    const { spec, window, closed } = opened({ camera: (on) => { told.push(on) }, placement: () => rect as never })
    const panel = await createPanelView(spec)
    entryOf(panel)?.cameraOn?.()
    rect = null
    expect(panel.reposition()).toBe(false)
    expect(panel.isOpen()).toBe(false)
    expect(told).toEqual([true, false])
    expect(closed).toEqual(['gone'])
    expect(window.children).toEqual([])
    expect(lastView().webContents.closed).toBe(1)
  })

  it('ends with the camera off when its renderer goes, and goes on closing when its owner throws about the camera', async () => {
    const told: boolean[] = []
    const first = opened({ camera: (on) => { told.push(on) } })
    const gone = await createPanelView(first.spec)
    entryOf(gone)?.cameraOn?.()
    lastView().webContents.destroyed = true
    lastView().webContents.listeners.get('destroyed')?.forEach((listener) => { listener() })
    expect(told).toEqual([true, false])
    expect(first.closed).toEqual(['gone'])

    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const second = opened({ camera: () => { throw new Error('owner failed') } })
    const panel = await createPanelView(second.spec)
    expect(() => { entryOf(panel)?.cameraOn?.() }).not.toThrow()
    panel.close()
    expect(second.closed).toEqual(['closed'])
    error.mockRestore()
  })
})

describe('the panels the browser takes back', () => {
  it('end as gone and not as closed by their owner, so the owner hears of it', async () => {
    const { spec, window, closed } = opened()
    const panel = await createPanelView(spec)
    closePanelsOf('integration:held')
    expect(closed).toEqual(['gone'])
    expect(panel.isOpen()).toBe(false)
    expect(window.children).toEqual([])
  })
})
