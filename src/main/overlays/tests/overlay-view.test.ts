// The view's construction: the same contract the toolbar popovers keep (a
// theme-coloured background before the first attach, a locked navigation, a
// preload that is gated on the exact address) for a view the host builds.
import { afterEach, describe, expect, it, vi } from 'vitest'

const { calls, theme, state, menus } = vi.hoisted(() => ({
  calls: [] as string[],
  theme: { dark: false },
  state: { options: null as unknown, contents: null as Record<string, ReturnType<typeof vi.fn> | number | { handle: ReturnType<typeof vi.fn> }> | null, view: null as unknown },
  menus: [] as unknown[][]
}))

vi.mock('electron', () => ({
  app: { isPackaged: false },
  webContents: { getFocusedWebContents: () => null },
  nativeTheme: { get shouldUseDarkColors () { return theme.dark }, on: vi.fn() },
  BaseWindow: { getAllWindows: () => [{ id: 1, contentView: { children: [state.view] } }] },
  WebContentsView: vi.fn().mockImplementation(function (this: Record<string, unknown>, options: unknown) {
    state.options = options
    state.view = this
    this.webContents = state.contents = {
      id: 7,
      ipc: { handle: vi.fn() },
      on: vi.fn(),
      once: vi.fn(),
      setWindowOpenHandler: vi.fn(() => { calls.push('lock') }),
      loadURL: vi.fn().mockResolvedValue(undefined),
      isDestroyed: vi.fn(() => false),
      isLoading: vi.fn(() => false),
      close: vi.fn(),
      focus: vi.fn(),
      send: vi.fn()
    }
    this.setBackgroundColor = vi.fn((color: string) => { calls.push(`background:${color}`) })
    this.setBorderRadius = vi.fn((radius: number) => { calls.push(`radius:${String(radius)}`) })
    this.setBounds = vi.fn()
    this.setVisible = vi.fn((visible: boolean) => { calls.push(`visible:${String(visible)}`) })
  })
}))
vi.mock('../../shell/context-menu.js', () => ({ showContextMenu: (...args: unknown[]) => { menus.push(args) } }))

const { createOverlayView, overlayUrl } = await import('../overlay-view.js')

const PORT = { ready: vi.fn(), request: vi.fn(), size: vi.fn(), close: vi.fn() }
const spec = (surface: 'panel' | 'menu' | 'page' | 'clear' = 'panel'): Parameters<typeof createOverlayView>[0] =>
  ({ dirname: '/app/out/main', def: { name: 'demo', surface }, port: PORT, onBlur: vi.fn(), onTake: vi.fn(), onFocus: vi.fn(), onGone: vi.fn() })

afterEach(() => { calls.length = 0; theme.dark = false })

describe('overlayUrl', () => {
  it('names the overlay and its surface after the entry', () => {
    expect(overlayUrl({ name: 'tab-search', surface: 'panel' }))
      .toBe('orivon-shell://renderer/overlay/index.html?overlay=tab-search&surface=panel')
  })
})

describe('createOverlayView', () => {
  it('paints the surface colour and locks navigation before anything can attach it', () => {
    createOverlayView(spec('panel'))
    expect(calls.slice(0, 2)).toEqual(['background:#e5e5ec', 'lock'])
  })

  it('takes the menu surface\'s colour, and the dark one under a dark theme', () => {
    theme.dark = true
    createOverlayView(spec('menu'))
    expect(calls[0]).toBe('background:#2b2c31')
  })

  it('takes the page surface\'s colour, which is an internal page\'s, light and dark', () => {
    createOverlayView(spec('page'))
    expect(calls[0]).toBe('background:#f4f4f8')
    calls.length = 0
    theme.dark = true
    createOverlayView(spec('page'))
    expect(calls[0]).toBe('background:#17181c')
  })

  it('takes no colour at all on the clear surface, in either theme: its page paints what lies over the view under it', () => {
    createOverlayView(spec('clear'))
    expect(calls[0]).toBe('background:#00000000')
    calls.length = 0
    theme.dark = true
    createOverlayView(spec('clear'))
    expect(calls[0]).toBe('background:#00000000')
  })

  it('is sandboxed, isolated, in the shell partition, and told its own exact address', () => {
    createOverlayView(spec())
    expect(state.options).toMatchObject({ webPreferences: {
      preload: '/app/out/preload/overlay.js', partition: 'persist:orivon-shell', sandbox: true, contextIsolation: true, nodeIntegration: false,
      additionalArguments: ['--orivon-overlay-url=orivon-shell://renderer/overlay/index.html?overlay=demo&surface=panel']
    } })
  })

  it('has rounded corners and handles the overlay channel on its own webContents', () => {
    createOverlayView(spec())
    expect(calls).toContain('radius:10')
    expect((state.contents?.['ipc'] as { handle: ReturnType<typeof vi.fn> }).handle).toHaveBeenCalledTimes(1)
  })

  it('gives a text box the edit menu, in the window the view sits in, and nothing on a right-click elsewhere', () => {
    menus.length = 0
    createOverlayView(spec())
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const handler = on.mock.calls.find((call) => call[0] === 'context-menu')?.[1] as (event: unknown, params: unknown) => void
    handler({}, { isEditable: false, selectionText: '' })
    expect(menus).toHaveLength(0)
    handler({}, { isEditable: true, selectionText: '' })
    expect(menus).toHaveLength(1)
    expect(menus[0]?.[2]).toMatchObject({ window: { id: 1 }, kiosk: true })
  })

  it('reports blur and focus to the host', () => {
    const s = spec()
    createOverlayView(s)
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    expect(on.mock.calls.map(([event]) => event)).toEqual(expect.arrayContaining(['blur', 'focus']))
  })

  it('reports a focus after the native call that raised it has returned, so focus handed back from it holds', async () => {
    const onFocus = vi.fn()
    createOverlayView({ ...spec(), onFocus })
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const raise = on.mock.calls.find(([event]) => event === 'focus')?.[1] as () => void
    raise()
    expect(onFocus).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(onFocus).toHaveBeenCalledTimes(1)
  })

  it('reports the view taking the keyboard inside the focus event itself, ahead of the deferred hand-back', async () => {
    const onTake = vi.fn()
    const onFocus = vi.fn()
    createOverlayView({ ...spec(), onTake, onFocus })
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const raise = on.mock.calls.find(([event]) => event === 'focus')?.[1] as () => void
    raise()
    expect(onTake).toHaveBeenCalledTimes(1)
    expect(onFocus).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(onFocus).toHaveBeenCalledTimes(1)
  })

  it('reports a blur after the native call that raised it has returned', async () => {
    const onBlur = vi.fn()
    createOverlayView({ ...spec(), onBlur })
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const raise = on.mock.calls.find(([event]) => event === 'blur')?.[1] as () => void
    raise()
    expect(onBlur).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(onBlur).toHaveBeenCalledTimes(1)
  })

  it('hands every key press to the host, and drops the one the host says to', () => {
    const onKey = vi.fn((input: { key: string }) => input.key === 'Enter')
    createOverlayView({ ...spec(), onKey })
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const listener = on.mock.calls.find(([event]) => event === 'before-input-event')?.[1] as (event: { preventDefault: () => void }, input: unknown) => void
    expect(listener).toBeTypeOf('function')
    const event = { preventDefault: vi.fn() }
    listener(event, { type: 'keyDown', key: 'Tab', isAutoRepeat: false })
    expect(event.preventDefault).not.toHaveBeenCalled()
    listener(event, { type: 'keyDown', key: 'Enter', isAutoRepeat: true })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    listener(event, { type: 'keyUp', key: 'Enter', isAutoRepeat: false })
    expect(onKey).toHaveBeenCalledTimes(2)
  })

  it('reports a renderer that died to the host', () => {
    const onGone = vi.fn()
    createOverlayView({ ...spec(), onGone })
    const on = state.contents?.['on'] as ReturnType<typeof vi.fn>
    const registered = on.mock.calls.find(([event]) => event === 'render-process-gone')
    expect(registered?.[1]).toBe(onGone)
  })

  it('repaints on a theme change', () => {
    const view = createOverlayView(spec())
    calls.length = 0
    theme.dark = true
    view.refreshBackground()
    expect(calls).toEqual(['background:#1e1f24'])
  })

  it('focuses at once when loaded, and after loading when not, unless no longer wanted', () => {
    const view = createOverlayView(spec())
    const contents = state.contents as { focus: ReturnType<typeof vi.fn>, isLoading: ReturnType<typeof vi.fn>, once: ReturnType<typeof vi.fn> }
    view.focusWhenReady(() => true)
    expect(contents.focus).toHaveBeenCalledTimes(1)
    contents.isLoading.mockReturnValue(true)
    let wanted = true
    view.focusWhenReady(() => wanted)
    expect(contents.focus).toHaveBeenCalledTimes(1)
    wanted = false
    ;(contents.once.mock.calls[0]?.[1] as () => void)()
    expect(contents.focus).toHaveBeenCalledTimes(1)
  })

  it('shows an attached view, and hides one without taking it out of its window', () => {
    const view = createOverlayView(spec())
    const parent = { addChildView: vi.fn(() => { calls.push('add') }), removeChildView: vi.fn(() => { calls.push('remove') }) }
    calls.length = 0
    view.attach(parent as never)
    view.hide()
    view.attach(parent as never)
    expect(calls).toEqual(['add', 'visible:true', 'visible:false', 'add', 'visible:true'])
    expect(parent.removeChildView).not.toHaveBeenCalled()
    view.detach(parent as never)
    expect(parent.removeChildView).toHaveBeenCalledTimes(1)
  })
})
