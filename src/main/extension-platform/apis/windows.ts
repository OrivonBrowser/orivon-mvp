// `chrome.windows`: the windows that hold the session's tabs.
import type { BaseWindow } from 'electron'
import type { CallerWindow, ExtensionCall, PlatformCore, TabDetailsSource } from '../types.js'
import { describeWindow, windowTabs, windowTypeOf, type WindowDetails } from './window-object.js'
import { createDetails, fields, refuseStateMix, updateDetails, type Fields } from './window-requests.js'
import { openedUrls } from './window-url.js'

const WINDOW_ID_CURRENT = -2

export function installWindows (core: PlatformCore, details: TabDetailsSource, callerWindow: CallerWindow): void {
  const { record, router } = core
  /** The windows told of as created and not yet as removed. */
  const open = new Set<number>()
  const watched = new WeakSet<BaseWindow>()

  const live = (window: BaseWindow | undefined): BaseWindow | undefined => window === undefined || window.isDestroyed() ? undefined : window
  const known = (id: unknown): BaseWindow | undefined => typeof id === 'number' ? live(record.windowById(id)) : undefined
  const lastFocused = (): BaseWindow | undefined => live(record.currentWindow())
  /** `-2` is the caller's own window when it is one of these, else the one last focused. */
  const named = (call: ExtensionCall, id: unknown): BaseWindow | undefined => {
    if (id !== WINDOW_ID_CURRENT) return known(id)
    const own = live(callerWindow(call))
    return (own === undefined ? undefined : known(own.id)) ?? lastFocused()
  }

  const populated = (call: ExtensionCall, window: BaseWindow): WindowDetails =>
    ({ ...describeWindow(core, window), tabs: windowTabs(core, details, window, call.extension) })
  const answer = (call: ExtensionCall, window: BaseWindow, options: Fields): WindowDetails =>
    options.populate === true ? populated(call, window) : describeWindow(core, window)

  /** Every known window of the types asked for, the earliest first; no types means all. */
  const ofTypes = (types: unknown): BaseWindow[] => {
    const all = record.windows().filter((window) => !window.isDestroyed())
    return Array.isArray(types) && types.length > 0 ? all.filter((window) => types.includes(windowTypeOf(core, window))) : all
  }
  const lastFocusedOf = (call: ExtensionCall, options: Fields): WindowDetails | null => {
    const wanted = ofTypes(options.windowTypes)
    const last = lastFocused()
    const found = last !== undefined && wanted.includes(last) ? last : wanted.find((window) => window.isFocused()) ?? wanted[0]
    // A window the shell has focused may not be in the list yet: it still answers when any type will do.
    const window = found ?? (Array.isArray(options.windowTypes) && options.windowTypes.length > 0 ? undefined : last)
    return window === undefined ? null : answer(call, window, options)
  }

  const send = (event: string, value: unknown): void => { router.send(undefined, event, value) }
  const guarded = (what: string, run: () => void): void => {
    try {
      run()
    } catch (error) {
      console.error(`[extensions] ${what} could not be told:`, error)
    }
  }
  const removed = (id: number): void => {
    if (open.delete(id)) send('windows.onRemoved', id)
  }

  /** Tells of a window once, and listens to it once. */
  const announce = (window: BaseWindow): void => {
    if (window.isDestroyed() || watched.has(window)) return
    watched.add(window)
    const id = window.id
    open.add(id)
    const bounds = (): void => {
      guarded('windows.onBoundsChanged', () => {
        if (!window.isDestroyed() && open.has(id)) send('windows.onBoundsChanged', { ...describeWindow(core, window), tabs: windowTabs(core, details, window) })
      })
    }
    window.on('resize', bounds)
    window.on('move', bounds)
    window.once('closed', () => { guarded('windows.onRemoved', () => { removed(id) }) })
    send('windows.onCreated', { ...describeWindow(core, window), tabs: windowTabs(core, details, window) })
  }

  record.on('window-added', (window) => { guarded('windows.onCreated', () => { announce(window) }) })
  record.on('window-closed', (id) => { guarded('windows.onRemoved', () => { removed(id) }) })
  record.on('window-focused', (window) => {
    guarded('windows.onFocusChanged', () => { if (!window.isDestroyed()) send('windows.onFocusChanged', window.id) })
  })

  router.handle('windows.get', (call, windowId, options) => {
    const window = named(call, windowId)
    return window === undefined ? { id: -1 } : answer(call, window, fields(options))
  })

  router.handle('windows.getCurrent', (call, options) => {
    const own = live(callerWindow(call))
    return own === undefined ? lastFocusedOf(call, fields(options)) : answer(call, own, fields(options))
  })

  router.handle('windows.getLastFocused', (call, options) => lastFocusedOf(call, fields(options)))

  router.handle('windows.getAll', (call, options) => {
    const wanted = fields(options)
    return ofTypes(wanted.windowTypes).map((window) => answer(call, window, wanted))
  })

  router.handle('windows.create', async (call, props) => {
    const request = fields(props)
    const url = request.url === undefined || request.url === null ? undefined : openedUrls(request.url, call.extension.url)
    if (core.host.createWindow === undefined) throw new Error('createWindow is not implemented')
    const window = live(await record.createWindow(createDetails(request, url)))
    if (window === undefined) return null
    announce(window)
    return populated(call, window)
  })

  router.handle('windows.update', (call, windowId, props) => {
    const window = named(call, windowId)
    if (window === undefined) return undefined
    const request = fields(props)
    refuseStateMix(request)
    const { state } = request
    if ((state === 'normal' || state === 'maximized' || state === 'minimized') && window.isFullScreen()) window.setFullScreen(false)
    // `fullscreen` does nothing: a window without its address bar can pass for any site, so only the person enters it.
    if (state === 'maximized') window.maximize()
    else if (state === 'minimized') window.minimize()
    else if (state === 'normal' && (window.isMinimized() || window.isMaximized())) window.restore()
    core.host.updateWindow?.(window, updateDetails(request))
    return window.isDestroyed() ? undefined : describeWindow(core, window)
  })

  router.handle('windows.remove', (call, windowId = WINDOW_ID_CURRENT) => {
    const window = named(call, windowId)
    if (window === undefined) return
    announce(window)
    const id = window.id
    record.removeWindow(window)
    // `closed` tells of it otherwise: a window may refuse to close.
    if (window.isDestroyed()) removed(id)
  })
}
