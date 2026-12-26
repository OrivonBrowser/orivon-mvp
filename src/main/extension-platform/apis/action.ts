// `chrome.action` and `chrome.browserAction`: the buttons of the toolbar, their values, clicks and popups.
import type { BaseWindow, Rectangle, WebContents } from 'electron'
import { TOOLBAR_CALLS, TOOLBAR_CHANGED_CHANNEL, type ToolbarPress, type ToolbarState } from '../messages.js'
import { extensionPolicy } from '../policy.js'
import type { CallHandler, ContextMenus, ExtensionPopup, ListedAction, PlatformCore, TabDetailsSource, ToolbarActions } from '../types.js'
import { createClicks } from './action-click.js'
import { iconResponse } from './action-icon.js'
import { showActionMenu } from './action-menu.js'
import { actionOf, forgetDocument, setBrowserText, setColor, setIcon, setText, tabIdOf, toToolbar, valueFor, type Action, type Values } from './action-values.js'

/** `chrome.windows.WINDOW_ID_CURRENT`. */
const CURRENT_WINDOW = -2

/** A press as the toolbar sends it; undefined for anything else. */
export function readPress (value: unknown): ToolbarPress | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const { kind, extensionId, tabId, anchor, alignment } = value as Record<string, unknown>
  if (kind !== 'click' && kind !== 'contextmenu') return undefined
  if (typeof extensionId !== 'string' || typeof tabId !== 'number' || !Number.isInteger(tabId)) return undefined
  if (typeof anchor !== 'object' || anchor === null) return undefined
  const { x, y, width, height } = anchor as Record<string, unknown>
  if (![x, y, width, height].every((side) => Number.isFinite(side))) return undefined
  const press: ToolbarPress = { kind, extensionId, tabId, anchor: { x, y, width, height } as Rectangle }
  if (typeof alignment === 'string') press.alignment = alignment
  return press
}

/** `popupCreated` is told of a popup as soon as its page exists, before it loads. */
export function installAction (core: PlatformCore, details: TabDetailsSource, menus: Pick<ContextMenus, 'actionItems'>, popupCreated: (popup: ExtensionPopup) => void): ToolbarActions {
  const { session, record, router, host } = core
  const actions = new Map<string, Action>()
  const toolbars = new Set<WebContents>()
  const hooked = new WeakSet<WebContents>()
  const navigated = new WeakSet<WebContents>()
  let telling = false

  const tell = (): void => {
    telling = false
    for (const toolbar of toolbars) {
      try {
        if (toolbar.isDestroyed()) toolbars.delete(toolbar)
        else toolbar.send(TOOLBAR_CHANGED_CHANNEL)
      } catch (error) {
        console.error('[extensions] could not tell a toolbar:', error)
      }
    }
  }
  const changed = (): void => {
    if (telling) return
    telling = true
    queueMicrotask(tell)
  }

  /** The button of a loaded extension, made at its first use; undefined when it has none. */
  const actionFor = (id: string): Action | undefined => {
    const known = actions.get(id)
    if (known !== undefined) return known
    const extension = session.extensions.getExtension(id)
    const made = extension == null ? undefined : actionOf(extension)
    if (made !== undefined) actions.set(id, made)
    return made
  }

  const clicks = createClicks(core, details, actionFor, popupCreated)

  session.extensions.on('extension-loaded', (_event, extension) => {
    try {
      actions.delete(extension.id)
      const made = actionOf(extension)
      if (made !== undefined) actions.set(extension.id, made)
      changed()
    } catch (error) {
      console.error(`[extensions] could not make the button of ${extension.id}:`, error)
    }
  })
  session.extensions.on('extension-unloaded', (_event, extension) => {
    try {
      clicks.closePopupOf(extension.id)
      if (actions.delete(extension.id)) changed()
    } catch (error) {
      console.error(`[extensions] could not remove the button of ${extension.id}:`, error)
    }
  })

  record.on('front-changed', changed)
  record.on('tab-removed', (tabId) => {
    for (const action of actions.values()) action.tabs.delete(tabId)
    changed()
  })
  record.on('tab-added', (tab) => {
    if (navigated.has(tab) || tab.isDestroyed()) return
    navigated.add(tab)
    const tabId = tab.id
    tab.on('did-navigate', () => {
      let dropped = false
      for (const action of actions.values()) dropped = forgetDocument(action, tabId) || dropped
      if (dropped) changed()
    })
  })

  const setter = (set: (action: Action | undefined, given: unknown) => void): CallHandler => (call, given) => {
    set(actionFor(call.extension.id), given)
    changed()
  }
  const getter = <K extends 'title' | 'popup' | 'text' | 'color'>(property: K): CallHandler => (call, given): Values[K] => {
    const tabId = tabIdOf(given)
    const action = actionFor(call.extension.id)
    return action === undefined ? undefined : valueFor(action, property, tabId)
  }
  router.handle('browserAction.setTitle', setter((action, given) => { setText(action, 'title', given) }))
  router.handle('browserAction.setBadgeText', setter((action, given) => { setText(action, 'text', given) }))
  router.handle('browserAction.setPopup', setter((action, given) => { setText(action, 'popup', given) }))
  router.handle('browserAction.setBadgeBackgroundColor', setter(setColor))
  router.handle('browserAction.setIcon', setter((action, given) => { setIcon(action, given, Date.now()) }))
  router.handle('browserAction.getTitle', getter('title'))
  router.handle('browserAction.getBadgeText', getter('text'))
  router.handle('browserAction.getPopup', getter('popup'))
  router.handle('browserAction.getBadgeBackgroundColor', getter('color'))
  // The browser's own answer, registered later, takes this one's place.
  router.handle('browserAction.getUserSettings', () => ({ isOnToolbar: true }))

  router.handle('browserAction.openPopup', async (call, options) => {
    const windowId = (options as { windowId?: unknown } | null | undefined)?.windowId
    const window = typeof windowId === 'number' && windowId !== CURRENT_WINDOW ? record.windowById(windowId) : record.currentWindow()
    if (window === undefined || window.isDestroyed() || clicks.othersInFront(window)) return
    let anchor: Rectangle | undefined
    try {
      anchor = await extensionPolicy().popupAnchor?.(call.extension.id, window)
    } catch (error) {
      console.error('[extensions] could not place a popup under its button:', error)
    }
    // The window may have closed, or changed its tab, while the toolbar was asked.
    if (window.isDestroyed() || clicks.othersInFront(window)) return
    clicks.press({
      extensionId: call.extension.id,
      counted: false,
      window,
      tabId: -1,
      anchorRect: anchor ?? { x: window.getSize()[0]! - 64, y: 0, width: 64, height: 64 }
    })
  })

  const nameOf = (id: string): string => session.extensions.getExtension(id)?.name ?? ''
  const sorted = (): Action[] => [...actions.values()]
    .sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id), undefined, { sensitivity: 'base' }))
  const visible = (): Action[] => sorted().filter((action) => extensionPolicy().showsAction(action.id))
  const listed = (action: Action, tabId?: number): ListedAction => ({
    id: action.id,
    title: valueFor(action, 'title', tabId) ?? '',
    hasPopup: (valueFor(action, 'popup', tabId) ?? '') !== ''
  })
  const windowOf = (toolbar: WebContents): BaseWindow | undefined => {
    const window = host.windowOf?.(toolbar)
    return window === undefined || window.isDestroyed() ? undefined : window
  }

  router.handleToolbar(TOOLBAR_CALLS.state, (sender): ToolbarState => {
    clicks.watchToolbar(sender)
    const window = windowOf(sender) ?? record.currentWindow()
    const activeTabId = window === undefined ? undefined : record.frontTab(window)?.id
    return {
      ...(activeTabId === undefined ? {} : { activeTabId }),
      actions: visible().map((action) => ({
        ...toToolbar(action.general),
        id: action.id,
        letter: (Array.from(nameOf(action.id).trim())[0] ?? '').toUpperCase(),
        tabs: Object.fromEntries([...action.tabs].map(([tabId, values]) => [tabId, toToolbar(values)]))
      }))
    }
  })

  router.handleToolbar(TOOLBAR_CALLS.press, (sender, value) => {
    const press = readPress(value)
    if (press === undefined) {
      console.debug('[extensions] ignored a press the toolbar did not shape as one')
      return
    }
    const window = windowOf(sender)
    if (press.kind === 'contextmenu') {
      showActionMenu(core, menus, press.extensionId, press.anchor, window)
      return
    }
    if (clicks.closesPopup(sender, press.extensionId)) return
    clicks.press({ extensionId: press.extensionId, counted: true, window, tabId: press.tabId, anchorRect: press.anchor, alignment: press.alignment })
  })

  router.handleToolbar(TOOLBAR_CALLS.watch, (sender) => {
    if (sender.isDestroyed()) return
    clicks.watchToolbar(sender)
    toolbars.add(sender)
    if (hooked.has(sender)) return
    hooked.add(sender)
    sender.once('destroyed', () => { toolbars.delete(sender) })
  })
  router.handleToolbar(TOOLBAR_CALLS.unwatch, (sender) => { toolbars.delete(sender) })

  return {
    setBadgeText: (extensionId, tabId, text) => {
      const action = actionFor(extensionId)
      if (action === undefined) return
      setBrowserText(action, tabId, text)
      changed()
    },
    list: () => visible().map((action) => listed(action)),
    listAll: (tabId) => sorted().map((action) => ({ ...listed(action, tabId), badge: valueFor(action, 'text', tabId) ?? '' })),
    activate: (extensionId, window, anchor) => {
      if (window.isDestroyed()) return
      clicks.press({ extensionId, counted: true, window, tabId: -1, anchorRect: anchor })
    },
    notifyChanged: changed,
    openPopup: clicks.openPopup,
    popupParentOf: clicks.popupParentOf,
    icon: (address) => iconResponse(address, (id) => {
      const extension = session.extensions.getExtension(id)
      const action = extension == null ? undefined : actionFor(id)
      return extension == null || action === undefined ? undefined : { action, root: extension.path }
    })
  }
}
