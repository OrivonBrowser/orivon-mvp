// Which toolbar icon asked, and where focus goes when a popup closes. The popup
// closes itself on blur, so the click on another icon arrives at main after the
// popup is already gone; a toggle read as the echo of its own icon is dropped,
// one for a different icon is not.
import { afterEach, describe, expect, it, vi } from 'vitest'

interface FakeWebContents {
  id: number
  handlers: Map<string, () => void>
  on: (event: string, handler: () => void) => void
  once: ReturnType<typeof vi.fn>
  setWindowOpenHandler: ReturnType<typeof vi.fn>
  loadURL: ReturnType<typeof vi.fn>
  isDestroyed: () => boolean
  destroy: () => void
  isLoading: () => boolean
  isFocused: ReturnType<typeof vi.fn>
  close: ReturnType<typeof vi.fn>
  focus: ReturnType<typeof vi.fn>
}

const { views } = vi.hoisted(() => ({ views: [] as Array<{ webContents: FakeWebContents, args: readonly string[], view: Record<string, unknown> }> }))

vi.mock('electron', () => ({
  app: { isPackaged: false },
  WebContentsView: vi.fn().mockImplementation(function (this: Record<string, unknown>, options: { webPreferences: { additionalArguments: string[] } }) {
    let destroyed = false
    const handlers = new Map<string, () => void>()
    const webContents: FakeWebContents = {
      id: views.length + 1,
      handlers,
      on: (event, handler) => { handlers.set(event, handler) },
      once: vi.fn((event: string, handler: () => void) => { handlers.set(event, handler) }),
      setWindowOpenHandler: vi.fn(),
      loadURL: vi.fn().mockResolvedValue(undefined),
      isDestroyed: () => destroyed,
      destroy: () => { destroyed = true },
      isLoading: () => false,
      isFocused: vi.fn(() => false),
      close: vi.fn(() => { destroyed = true }),
      focus: vi.fn()
    }
    this['webContents'] = webContents
    this['setBackgroundColor'] = vi.fn()
    this['setBorderRadius'] = vi.fn()
    this['setBounds'] = vi.fn()
    this['setVisible'] = vi.fn()
    views.push({ webContents, args: options.webPreferences.additionalArguments, view: this })
  }),
  nativeTheme: { shouldUseDarkColors: false, on: vi.fn(), removeListener: vi.fn() }
}))
vi.mock('../../shell/renderer-entry.js', () => ({ rendererEntryUrl: () => 'file:///popup.html', validatedDevServerUrl: () => undefined }))
vi.mock('../../shell/shell-session.js', () => ({ SHELL_PARTITION: 'persist:orivon-shell' }))

const { createPopoverView } = await import('../popover-view.js')

/** A page that has told its height by the time it is shown. */
const DRAWS_AT_ONCE = (_contents: unknown, _url: string, height: (height: number) => void): (() => void) => { height(200); return () => {} }
const ANCHOR = { x: 0, y: 0, width: 10, height: 10 }
const BACKGROUND = { light: '#f2f2f7', dark: '#2b2c31' }

function setup (activeContents?: () => unknown, registerIpc: unknown = DRAWS_AT_ONCE): { popover: ReturnType<typeof createPopoverView>, attached: () => number } {
  let attached = 0
  const contentView = { addChildView: () => { attached += 1 }, removeChildView: () => { attached -= 1 } }
  const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), on: vi.fn() }
  const popover = createPopoverView(win as never, contentView as never, {
    dirname: '/app', entryPath: '/site-info/', entry: 'site-info',
    preloadRelPath: '../preload/site-info.js', urlArgName: 'orivon-site-info-url', align: 'left',
    background: BACKGROUND, registerIpc: registerIpc as never, activeContents: activeContents as never
  })
  return { popover, attached: () => attached }
}

const last = (): FakeWebContents => {
  const view = views.at(-1)
  if (view === undefined) throw new Error('no view built')
  return view.webContents
}

afterEach(() => { views.length = 0 })

/** Lets a blur's close run: it waits for the native call that blurred the popup to return. */
const afterNativeCall = async (): Promise<void> => { await new Promise((resolve) => { setImmediate(resolve) }) }

describe('putting a popup into the window', () => {
  it('makes the view visible when it is added, and again when it is restacked', () => {
    const { popover } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    const first = views.at(-1)?.view as { setVisible: ReturnType<typeof vi.fn> }
    expect(first.setVisible).toHaveBeenLastCalledWith(true)
    popover.close()
    first.setVisible.mockClear()

    popover.toggle(ANCHOR, { extraArgs: ['--page=main'], key: 'main' })
    popover.restack()

    const shown = views.at(-1)?.view as { setVisible: ReturnType<typeof vi.fn> }
    expect(shown.setVisible).toHaveBeenLastCalledWith(true)
  })
})

describe('a popup opened while a tab\'s first page was loading', () => {
  const page = (): { contents: never, emit: (event: string, ...args: unknown[]) => void } => {
    const listeners = new Map<string, Array<(...args: unknown[]) => void>>()
    const contents = {
      on: (event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, [...(listeners.get(event) ?? []), listener]) },
      removeListener: (event: string, listener: (...args: unknown[]) => void) => { listeners.set(event, (listeners.get(event) ?? []).filter((candidate) => candidate !== listener)) }
    }
    return { contents: contents as never, emit: (event, ...args) => { for (const listener of listeners.get(event) ?? []) listener(...args) } }
  }

  it('takes the keyboard back once from the page that took it as it committed, and stays', async () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=tunnels'], key: 'tunnels' })
    const tab = page()
    popover.holdAgainstArrival(tab.contents)
    last().handlers.get('focus')?.()
    last().focus.mockClear()

    tab.emit('focus')
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(1)
    expect(last().focus).toHaveBeenCalledTimes(1)

    // The hold is spent: the next blur is a click away.
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)
  })

  it('closes on a click away once the popup has the keyboard, though the page took it from the chrome while the popup was still loading', async () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=tunnels'], key: 'tunnels' })
    const tab = page()
    popover.holdAgainstArrival(tab.contents)
    tab.emit('focus')
    last().handlers.get('focus')?.()
    last().focus.mockClear()

    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)
    expect(last().focus, 'the popup does not take the keyboard from the person who clicked away').not.toHaveBeenCalled()
  })

  it('closes on a blur that no page caused, or that a press in the page caused', async () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=tunnels'], key: 'tunnels' })
    const tab = page()
    popover.holdAgainstArrival(tab.contents)
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)

    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    expect(attached(), 'a different icon\'s click is fresh intent').toBe(1)
    const pressed = page()
    popover.holdAgainstArrival(pressed.contents)
    pressed.emit('input-event', {}, { type: 'mouseDown' })
    pressed.emit('focus')
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)
  })

  it('holds nothing for a popup that is not showing, nor after the page has loaded', async () => {
    const { popover, attached } = setup()
    const closed = page()
    popover.holdAgainstArrival(closed.contents)
    popover.toggle(ANCHOR, { extraArgs: ['--page=tunnels'], key: 'tunnels' })
    closed.emit('focus')
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)

    popover.toggle(ANCHOR, { extraArgs: ['--page=main'], key: 'main' })
    expect(attached(), 'a different icon\'s click is fresh intent').toBe(1)
    const loaded = page()
    popover.holdAgainstArrival(loaded.contents)
    loaded.emit('did-stop-loading')
    loaded.emit('focus')
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)
  })
})

describe('a toolbar icon\'s toggle while a popup it did not open is showing or just closed', () => {
  it('closes on a blur only after the call that blurred it has returned', async () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    // Still in the window inside the blur: Chromium blurs from within a native resize, which removing the view would end.
    expect(attached()).toBe(1)
    await afterNativeCall()
    expect(attached()).toBe(0)
  })

  it('opens the other page at once when the blur already closed the popup', async () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    last().handlers.get('blur')?.()
    await afterNativeCall()
    expect(attached()).toBe(0)
    popover.toggle(ANCHOR, { extraArgs: ['--page=main'], key: 'main' })
    expect(views).toHaveLength(2)
    expect(views[1]?.args).toContain('--page=main')
    expect(attached()).toBe(1)
  })

  it('still reads a second click on the same icon, after the blur, as the echo of its own close', () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    last().handlers.get('blur')?.()
    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    expect(views).toHaveLength(1)
    expect(attached()).toBe(0)
  })

  it('swaps to the other page when the popup is still showing', () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { extraArgs: ['--page=web3'], key: 'web3' })
    popover.toggle(ANCHOR, { extraArgs: ['--page=main'], key: 'main' })
    expect(views).toHaveLength(2)
    expect(views[1]?.args).toContain('--page=main')
    expect(attached()).toBe(1)
  })

  it('closes on the same icon while showing', () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    popover.toggle(ANCHOR, { key: 'main' })
    expect(attached()).toBe(0)
  })

  it('without a key behaves as one icon: the echo of its own blur close is dropped', () => {
    const { popover } = setup()
    popover.toggle(ANCHOR)
    last().handlers.get('blur')?.()
    popover.toggle(ANCHOR)
    expect(views).toHaveLength(1)
  })
})

describe('a click judged by the press it completes', () => {
  afterEach(() => { vi.useRealTimers() })

  it('a button held for longer than the debounce still closes the popup and leaves it closed', () => {
    vi.useFakeTimers()
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    vi.advanceTimersByTime(8)
    const pressedAt = Date.now()
    vi.advanceTimersByTime(900)
    popover.toggle(ANCHOR, { key: 'main' }, pressedAt)
    expect(views).toHaveLength(1)
    expect(attached()).toBe(0)
  })

  it('a second click whose press came after the close opens the popup again', () => {
    vi.useFakeTimers()
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    vi.advanceTimersByTime(150)
    popover.toggle(ANCHOR, { key: 'main' }, Date.now() - 20)
    expect(views).toHaveLength(2)
    expect(attached()).toBe(1)
  })

  it('a click with no press keeps the debounce', () => {
    vi.useFakeTimers()
    const { popover } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    vi.advanceTimersByTime(100)
    popover.toggle(ANCHOR, { key: 'main' })
    expect(views).toHaveLength(1)
    vi.advanceTimersByTime(300)
    popover.toggle(ANCHOR, { key: 'main' })
    expect(views).toHaveLength(2)
  })
})

describe('focus when a popup closes', () => {
  it('goes back to the active tab when the popup held it', () => {
    const tab = { isDestroyed: () => false, focus: vi.fn() }
    const { popover } = setup(() => tab)
    popover.toggle(ANCHOR, { key: 'main' })
    last().isFocused.mockReturnValue(true)
    popover.close()
    expect(tab.focus).toHaveBeenCalledTimes(1)
  })

  it('stays where the person put it when the popup was closed by a click elsewhere', () => {
    const tab = { isDestroyed: () => false, focus: vi.fn() }
    const { popover } = setup(() => tab)
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    expect(tab.focus).not.toHaveBeenCalled()
  })

  it('does not touch a destroyed tab, or fail when there is none', () => {
    const gone = { isDestroyed: () => true, focus: vi.fn() }
    const first = setup(() => gone)
    first.popover.toggle(ANCHOR, { key: 'main' })
    last().isFocused.mockReturnValue(true)
    first.popover.close()
    expect(gone.focus).not.toHaveBeenCalled()
    const second = setup(() => undefined)
    second.popover.toggle(ANCHOR, { key: 'main' })
    last().isFocused.mockReturnValue(true)
    expect(() => { second.popover.close() }).not.toThrow()
  })
})

describe('a popup whose page is gone while it shows', () => {
  it('closes when its renderer crashes, and the next click opens a new popup at once', () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('render-process-gone')?.()
    expect(attached()).toBe(0)
    expect(popover.isOpen()).toBe(false)
    popover.toggle(ANCHOR, { key: 'main' })
    expect(views).toHaveLength(2)
    expect(attached()).toBe(1)
  })

  it('closes without throwing when its contents are destroyed and the view no longer answers webContents', () => {
    const { popover, attached } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    const view = views[0]
    expect(view).toBeDefined()
    // The order the end-to-end run observed: the view has already lost its contents when blur arrives, and 'destroyed' follows.
    const contents = view?.webContents
    contents?.destroy()
    if (view !== undefined) view.view['webContents'] = undefined
    expect(() => { contents?.handlers.get('blur')?.() }).not.toThrow()
    contents?.handlers.get('destroyed')?.()
    expect(attached()).toBe(0)
    expect(popover.isOpen()).toBe(false)
    expect(() => { popover.close() }).not.toThrow()
    popover.toggle(ANCHOR, { key: 'main' })
    expect(views).toHaveLength(2)
    expect(attached()).toBe(1)
  })

  it('is closed by the window-level close even when the contents were destroyed first', () => {
    const { popover } = setup()
    popover.toggle(ANCHOR, { key: 'main' })
    const view = views[0]
    view?.webContents.destroy()
    if (view !== undefined) view.view['webContents'] = undefined
    expect(() => { popover.close() }).not.toThrow()
    expect(popover.isOpen()).toBe(false)
  })
})

describe('focus when the popup that holds the keyboard is gone', () => {
  it('goes back to the active tab when the popup crashes while shown', () => {
    const tab = { isDestroyed: () => false, focus: vi.fn() }
    const { popover } = setup(() => tab)
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('render-process-gone')?.()
    expect(tab.focus).toHaveBeenCalledTimes(1)
  })

  it('goes back to the active tab when the popup is destroyed while shown', () => {
    const tab = { isDestroyed: () => false, focus: vi.fn() }
    const { popover } = setup(() => tab)
    popover.toggle(ANCHOR, { key: 'main' })
    last().destroy()
    last().handlers.get('destroyed')?.()
    expect(tab.focus).toHaveBeenCalledTimes(1)
  })

  it('leaves focus alone when a click elsewhere had already closed the popup', async () => {
    const tab = { isDestroyed: () => false, focus: vi.fn() }
    const { popover } = setup(() => tab)
    popover.toggle(ANCHOR, { key: 'main' })
    last().handlers.get('blur')?.()
    await afterNativeCall()
    last().destroy()
    last().handlers.get('destroyed')?.()
    expect(tab.focus).not.toHaveBeenCalled()
  })
})

describe('a popup whose detaching throws', () => {
  it('still releases its contents and does not throw to the caller', () => {
    const detach = vi.fn(() => { throw new Error('window disposed') })
    const win = { getContentBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }), on: vi.fn() }
    const popover = createPopoverView(win as never, { addChildView: vi.fn(), removeChildView: detach } as never, {
      dirname: '/app', entryPath: '/site-info/', entry: 'site-info',
      preloadRelPath: '../preload/site-info.js', urlArgName: 'orivon-site-info-url', align: 'left',
      background: BACKGROUND, registerIpc: DRAWS_AT_ONCE
    })
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    popover.toggle(ANCHOR, { key: 'main' })
    expect(() => { popover.close() }).not.toThrow()
    expect(last().close).toHaveBeenCalledTimes(1)
    expect(popover.isOpen()).toBe(false)
    quiet.mockRestore()
  })
})

/** A page whose height the test tells when it likes. */
function slowPage (): { registerIpc: (contents: unknown, url: string, height: (height: number) => void, about: unknown) => () => void, draws: (height: number) => void, removed: ReturnType<typeof vi.fn>, abouts: unknown[] } {
  let tell: (height: number) => void = () => {}
  const removed = vi.fn()
  const abouts: unknown[] = []
  return { registerIpc: (_contents, _url, height, about) => { tell = height; abouts.push(about); return removed }, draws: (height) => { tell(height) }, removed, abouts }
}

describe('a popup whose page has not drawn yet', () => {
  it('is open but not on screen, and goes on screen at the height its page tells', () => {
    const page = slowPage()
    const { popover, attached } = setup(undefined, page.registerIpc)
    popover.toggle(ANCHOR, { key: 'main' })
    expect(popover.isOpen()).toBe(true)
    popover.restack()
    expect(attached()).toBe(0)
    expect(last().focus).not.toHaveBeenCalled()
    page.draws(300)
    expect(attached()).toBeGreaterThan(0)
    expect((views.at(-1)?.view as { setBounds: ReturnType<typeof vi.fn> }).setBounds).toHaveBeenLastCalledWith(expect.objectContaining({ height: 300 }))
    expect(last().focus).toHaveBeenCalled()
  })

  it('goes on screen all the same once the page has had long enough', () => {
    vi.useFakeTimers()
    try {
      const { popover, attached } = setup(undefined, slowPage().registerIpc)
      popover.toggle(ANCHOR, { key: 'main' })
      vi.advanceTimersByTime(3_000)
      expect(attached()).toBeGreaterThan(0)
    } finally { vi.useRealTimers() }
  })

  it('is never put on screen when it was closed first', () => {
    const page = slowPage()
    const { popover, attached } = setup(undefined, page.registerIpc)
    popover.toggle(ANCHOR, { key: 'main' })
    popover.close()
    page.draws(300)
    expect(attached()).toBe(0)
    expect(page.removed).toHaveBeenCalledOnce()
  })
})

describe('a popup built ahead of the click', () => {
  it('is the one the click shows, at once when it has drawn', () => {
    const page = slowPage()
    const { popover, attached } = setup(undefined, page.registerIpc)
    popover.prewarm({ key: 'main', about: { origin: 'https://a.example' } })
    popover.prewarm({ key: 'main', about: { origin: 'https://a.example' } })
    page.draws(240)
    expect(attached()).toBe(0)
    expect(popover.isOpen()).toBe(false)
    popover.toggle(ANCHOR, { key: 'main', about: { origin: 'https://a.example' } })
    expect(views).toHaveLength(1)
    expect(attached()).toBeGreaterThan(0)
  })

  it('serves no other thing: a click about another website gets a page of its own, and the first is ended', () => {
    const page = slowPage()
    const { popover } = setup(undefined, page.registerIpc)
    popover.prewarm({ key: 'main', about: { origin: 'https://a.example' } })
    popover.toggle(ANCHOR, { key: 'main', about: { origin: 'https://b.example' } })
    expect(views).toHaveLength(2)
    expect(views[0]?.webContents.close).toHaveBeenCalled()
    expect(page.abouts).toEqual([{ origin: 'https://a.example' }, { origin: 'https://b.example' }])
  })

  it('is ended when no click comes, when its page dies, and never built over a popup that shows', () => {
    vi.useFakeTimers()
    try {
      const page = slowPage()
      const { popover } = setup(undefined, page.registerIpc)
      popover.prewarm({ key: 'main' })
      vi.advanceTimersByTime(5_000)
      expect(views[0]?.webContents.close).toHaveBeenCalled()
      expect(page.removed).toHaveBeenCalledOnce()
      popover.prewarm({ key: 'main' })
      last().handlers.get('render-process-gone')?.()
      expect(page.removed).toHaveBeenCalledTimes(2)
      popover.toggle(ANCHOR, { key: 'main' })
      expect(views).toHaveLength(3)
      popover.prewarm({ key: 'web3' })
      expect(views).toHaveLength(3)
    } finally { vi.useRealTimers() }
  })
})
