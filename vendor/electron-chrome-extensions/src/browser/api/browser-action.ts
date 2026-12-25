import { Menu, MenuItem, nativeImage } from 'electron'
import type { ExtensionContext } from '../context'
import { PopupView } from '../popup'
export { setPopupHost } from '../popup'
export type { PopupHost, PopupPlacement } from '../popup'
import type { ExtensionEvent } from '../router'
import { tabAsInvoked } from './tabs'
import {
  getExtensionUrl,
  getExtensionManifest,
  getIconPath,
  resolveExtensionPath,
  matchSize,
  ResizeType,
} from './common'
import debug from 'debug'

const d = debug('electron-chrome-extensions:browserAction')

// Orivon patch: the module-level protocol.registerSchemesAsPrivileged() call
// upstream makes here is removed. ADR-0041 gives Orivon exactly one call
// site for that API (src/main/pages/internal-session.ts, before ready);
// 'crx' is registered there instead, with the same privileges.

// Orivon patch (UPSTREAM.md, patch 33): an optional hook, the same shape as
// router.ts's own setEventListenerFilter/setMessageSenderIdCheck, called
// from activateClick below with the tab the toolbar action was just
// clicked on. chrome.tabCapture.getMediaStreamId requires this -- Chrome
// refuses to capture a tab the extension was never invoked on ("Extension
// has not been invoked for the current page"), and nothing in this library
// tracked that at all before this. Set once, before the first activation
// (extension-host.ts).
type TabCaptureInvocationRecorder = (extensionId: string, tab: Electron.WebContents) => void
let gTabCaptureInvocationRecorder: TabCaptureInvocationRecorder | undefined

export function setTabCaptureInvocationRecorder(recorder: TabCaptureInvocationRecorder): void {
  gTabCaptureInvocationRecorder = recorder
}

// Orivon patch (UPSTREAM.md patch 46): which extensions' actions the chrome
// view's toolbar list shows (an unset check shows all of them), and a hook
// run once a click is counted, before any popup opens: true means the
// click was handled elsewhere (a side panel, an omnibox), so no popup and
// no onClicked. Both are set once, before the first activation.
let gActionVisibilityCheck: ((extensionId: string) => boolean) | undefined
// Orivon patch (UPSTREAM.md patch 76): `tab` is undefined when the page in front of `window` is one no
// extension instance tracks (an Orivon page, a tab of a session no extension is loaded into).
type ActionClickInterceptor = (
  extensionId: string,
  tab: Electron.WebContents | undefined,
  window: Electron.BaseWindow,
) => boolean
let gActionClickInterceptor: ActionClickInterceptor | undefined

export function setActionVisibilityCheck(check: (extensionId: string) => boolean): void {
  gActionVisibilityCheck = check
}

export function setActionClickInterceptor(intercept: ActionClickInterceptor): void {
  gActionClickInterceptor = intercept
}

// Orivon patch (UPSTREAM.md patch 50): the right-click menu of a toolbar
// action is built by Orivon, so its labels, its pin entry and what each
// item does are Orivon's. `extensionItems` is what the extension's own
// contextMenus asked for under 'browser_action'; the builder places them.
// Unset: the library's own menu.
// Orivon patch (UPSTREAM.md patch 74): `session` is the one the menu's toolbar belongs to, so
// an item that opens the extension's own page opens it in the instance the person clicked.
export type ActionMenuBuilder = (
  extensionId: string,
  extensionItems: Electron.MenuItem[],
  session: Electron.Session,
) => Array<Electron.MenuItemConstructorOptions | Electron.MenuItem>

let gActionMenuBuilder: ActionMenuBuilder | undefined

export function setActionMenuBuilder(builder: ActionMenuBuilder | undefined): void {
  gActionMenuBuilder = builder
}

// Orivon patch (UPSTREAM.md patch 69): where `chrome.action.openPopup()` anchors the popup -- the
// action's own toolbar icon, else the embedder's nearest stand-in -- in `window`'s content
// coordinates. Unset, or answering `undefined`: the window's top-right corner.
export type OpenPopupAnchor = (
  extensionId: string,
  window: Electron.BaseWindow,
) => Promise<Electron.Rectangle | undefined>

let gOpenPopupAnchor: OpenPopupAnchor | undefined

export function setOpenPopupAnchor(anchor: OpenPopupAnchor | undefined): void {
  gOpenPopupAnchor = anchor
}

interface ExtensionAction {
  color?: string
  text?: string
  title?: string
  icon?: chrome.browserAction.TabIconDetails
  popup?: string
  /** Last modified date for icon. */
  iconModified?: number
}

type ExtensionActionKey = keyof ExtensionAction

interface ActivateDetails {
  eventType: string
  extensionId: string
  tabId: number
  anchorRect: { x: number; y: number; width: number; height: number }
  alignment?: string
}

const getBrowserActionDefaults = (extension: Electron.Extension): ExtensionAction | undefined => {
  const manifest = getExtensionManifest(extension)
  const browserAction =
    manifest.manifest_version === 3
      ? manifest.action
      : manifest.manifest_version === 2
        ? manifest.browser_action
        : undefined
  if (typeof browserAction === 'object') {
    const manifestAction: chrome.runtime.ManifestAction = browserAction
    const action: ExtensionAction = {}

    action.title = manifestAction.default_title || manifest.name

    const iconPath = getIconPath(extension)
    if (iconPath) action.icon = { path: iconPath }

    if (manifestAction.default_popup) {
      action.popup = manifestAction.default_popup
    }

    return action
  }
}

// Orivon patch (UPSTREAM.md patch 78): what a page passes is checked against what Chrome documents, so
// per-tab state is kept under a tab's number only.
function tabIdOf(details: { tabId?: unknown } | undefined): number | undefined {
  const tabId = details?.tabId
  if (tabId === undefined || tabId === null) return undefined
  if (!Number.isInteger(tabId)) throw new TypeError('tabId must be an integer')
  return tabId as number
}

const VALUE_TYPES: Partial<Record<ExtensionActionKey, (value: unknown) => boolean>> = {
  color: (value) => typeof value === 'string' || (Array.isArray(value) && value.every((part) => typeof part === 'number')),
  text: (value) => typeof value === 'string',
  title: (value) => typeof value === 'string',
  popup: (value) => typeof value === 'string',
}

// Orivon patch (UPSTREAM.md patch 96): the handlers of the embedder's own toolbar arrive over crx-msg-remote,
// which names no extension; a call that resolves one came from an extension, and is refused.
function refuseExtension(event: ExtensionEvent, name: string): void {
  if (event.extension !== undefined) {
    throw new Error(`browserAction.${name} refused: it is the browser toolbar's, not '${event.extension.id}'s.`)
  }
}

interface ExtensionActionStore extends Partial<ExtensionAction> {
  tabs: { [key: string]: ExtensionAction }
}

export class BrowserActionAPI {
  private actionMap = new Map</* extensionId */ string, ExtensionActionStore>()
  // Orivon patch: `| undefined` added (exactOptionalPropertyTypes) --
  // activateClick assigns `undefined` here, which the bare `?:` form
  // refuses.
  private popup?: PopupView | undefined
  // Orivon patch (UPSTREAM.md, patch 33): the tab `this.popup` was opened
  // for -- getOpenPopup() below is chrome.runtime.getContexts()'s only way
  // to report a POPUP context's tabId, since PopupView itself carries no
  // tab of its own. Patch 76: undefined for a popup opened with no tab.
  private popupTabId?: number | undefined

  private observers: Set<Electron.WebContents> = new Set()
  private queuedUpdate: boolean = false
  // Orivon patch (UPSTREAM.md patch 93): the tab values whose badge text the host set, and the tabs already watched.
  private hostTexts = new WeakSet<ExtensionAction>()
  private watchedTabs = new WeakSet<Electron.WebContents>()

  constructor(private ctx: ExtensionContext) {
    const handle = this.ctx.router.apiHandler()

    const getter =
      (propName: ExtensionActionKey) =>
      ({ extension }: ExtensionEvent, details: chrome.browserAction.TabDetails = {}) => {
        const tabId = tabIdOf(details)
        const action = this.getAction(extension.id)

        // Orivon patch (UPSTREAM.md patch 95): a property the tab has no value of its own for is the general one.
        const own = tabId ? action.tabs[tabId]?.[propName] : undefined
        return own ?? action[propName]
      }

    const setDetails = (
      { extension }: ExtensionEvent,
      details: any,
      propName: ExtensionActionKey,
    ) => {
      const tabId = tabIdOf(details)
      let value = details[propName]

      if (typeof value === 'undefined' || value === null) {
        const defaults = getBrowserActionDefaults(extension)
        value = defaults ? defaults[propName] : value
      } else if (VALUE_TYPES[propName]?.(value) === false) {
        throw new TypeError(`${propName} has a type chrome.action does not take`)
      }

      const valueObj = { [propName]: value }
      const action = this.getAction(extension.id)

      if (tabId) {
        const tabAction = action.tabs[tabId] || (action.tabs[tabId] = {})
        Object.assign(tabAction, valueObj)
        if (propName === 'text') this.hostTexts.delete(tabAction)
      } else {
        Object.assign(action, valueObj)
      }

      this.onUpdate()
    }

    const setter =
      (propName: ExtensionActionKey) =>
      (event: ExtensionEvent, details: chrome.browserAction.TabDetails) =>
        setDetails(event, details, propName)

    const handleProp = (prop: string, key: ExtensionActionKey) => {
      handle(`browserAction.get${prop}`, getter(key))
      handle(`browserAction.set${prop}`, setter(key))
    }

    handleProp('BadgeBackgroundColor', 'color')
    handleProp('BadgeText', 'text')
    handleProp('Title', 'title')
    handleProp('Popup', 'popup')

    handle('browserAction.getUserSettings', (): chrome.action.UserSettings => {
      // TODO: allow extension pinning
      return { isOnToolbar: true }
    })

    // setIcon is unique in that it can pass in a variety of properties. Here we normalize them
    // to use 'icon'.
    handle(
      'browserAction.setIcon',
      (event, { tabId, ...details }: chrome.browserAction.TabIconDetails) => {
        // TODO: icon paths need to be resolved relative to the sender url. In
        // the case of service workers, we need an API to get the script url.
        setDetails(event, { tabId, icon: details }, 'icon')
        setDetails(event, { tabId, iconModified: Date.now() }, 'iconModified')
      },
    )

    handle('browserAction.openPopup', this.openPopup)

    // browserAction preload API
    const preloadOpts = { allowRemote: true, extensionContext: false }
    handle('browserAction.getState', this.getState.bind(this), preloadOpts)
    handle('browserAction.activate', this.activate.bind(this), preloadOpts)
    handle(
      'browserAction.addObserver',
      (event) => {
        refuseExtension(event, 'addObserver')
        if (event.type != 'frame') return
        const observer = event.sender
        this.observers.add(observer)
        observer.once?.('destroyed', () => {
          this.observers.delete(observer)
        })
      },
      preloadOpts,
    )
    handle(
      'browserAction.removeObserver',
      (event) => {
        refuseExtension(event, 'removeObserver')
        if (event.type != 'frame') return
        const { sender: observer } = event
        this.observers.delete(observer)
      },
      preloadOpts,
    )

    this.ctx.store.on('active-tab-changed', () => {
      this.onUpdate()
    })

    // Orivon patch (UPSTREAM.md patch 93): what was set for one tab was about the document it held.
    this.ctx.store.on('tab-added', (tab: Electron.WebContents) => {
      if (this.watchedTabs.has(tab)) return
      this.watchedTabs.add(tab)
      tab.on('did-navigate', () => { this.clearTabValues(tab.id) })
    })

    // Clear out tab details when removed
    this.ctx.store.on('tab-removed', (tabId: number) => {
      for (const [, actionDetails] of this.actionMap) {
        if (actionDetails.tabs[tabId]) {
          delete actionDetails.tabs[tabId]
        }
      }
      this.onUpdate()
    })

    this.setupSession(this.ctx.session)
  }

  private setupSession(session: Electron.Session) {
    const sessionExtensions = session.extensions || session
    sessionExtensions.on('extension-loaded', (event, extension) => {
      this.processExtension(extension)
    })

    sessionExtensions.on('extension-unloaded', (event, extension) => {
      this.removeActions(extension.id)
    })
  }

  handleCRXRequest(request: GlobalRequest): GlobalResponse {
    d('%s', request.url)

    try {
      const url = new URL(request.url)
      const { hostname: requestType } = url

      switch (requestType) {
        case 'extension-icon': {
          const tabId = url.searchParams.get('tabId')

          const fragments = url.pathname.split('/')
          // Orivon patch: `?? ''` on all three -- root tsconfig's
          // noUncheckedIndexedAccess (vendor/tsconfig.json does not set it)
          // types an array read as possibly `undefined`; a genuinely short
          // pathname behaves exactly as before (no matching extension/icon
          // found, or NaN into parseInt, same as an `undefined` argument
          // gave previously).
          const extensionId = fragments[1] ?? ''
          const imageSize = parseInt(fragments[2] ?? '', 10)
          const resizeType = parseInt(fragments[3] ?? '', 10) || ResizeType.Up

          const sessionExtensions = this.ctx.session.extensions || this.ctx.session
          const extension = sessionExtensions.getExtension(extensionId)

          let iconDetails: chrome.browserAction.TabIconDetails | undefined

          const action = this.actionMap.get(extensionId)
          if (action) {
            iconDetails = (tabId && action.tabs[tabId]?.icon) || action.icon
          }

          let iconImage

          if (extension && iconDetails) {
            if (typeof iconDetails.path === 'string') {
              const iconAbsPath = resolveExtensionPath(extension, iconDetails.path)
              if (iconAbsPath) iconImage = nativeImage.createFromPath(iconAbsPath)
            } else if (typeof iconDetails.path === 'object') {
              const imagePath = matchSize(iconDetails.path, imageSize, resizeType)
              const iconAbsPath = imagePath && resolveExtensionPath(extension, imagePath)
              if (iconAbsPath) iconImage = nativeImage.createFromPath(iconAbsPath)
            } else if (typeof iconDetails.imageData === 'string') {
              iconImage = nativeImage.createFromDataURL(iconDetails.imageData)
            } else if (typeof iconDetails.imageData === 'object') {
              const imageData = matchSize(iconDetails.imageData as any, imageSize, resizeType)
              iconImage = imageData ? nativeImage.createFromDataURL(imageData) : undefined
            }

            if (iconImage?.isEmpty()) {
              d('crx: icon image is empty', iconDetails)
            }
          }

          if (iconImage) {
            return new Response(new Uint8Array(iconImage.toPNG()), {
              status: 200,
              headers: {
                'Content-Type': 'image/png',
              },
            })
          }

          d('crx: no icon image for %s', extensionId)
          return new Response(null, { status: 400 })
        }
        default: {
          d('crx: invalid request %s', requestType)
          return new Response(null, { status: 400 })
        }
      }
    } catch (e) {
      console.error(e)
      return new Response(null, { status: 500 })
    }
  }

  private getAction(extensionId: string) {
    let action = this.actionMap.get(extensionId)
    if (!action) {
      action = { tabs: {} }
      this.actionMap.set(extensionId, action)
      this.onUpdate()
    }

    return action
  }

  // Orivon patch: same tab-scoped write and onUpdate() broadcast
  // setDetails('BadgeText') makes for an extension calling
  // chrome.action.setBadgeText on itself, for a caller (main-process code,
  // not an extension) that already has the extensionId/tabId/text it wants
  // set and skips the ExtensionEvent/default-value lookup that path needs.
  setBadgeTextFromMain(extensionId: string, tabId: number, text: string): void {
    const action = this.getAction(extensionId)
    const tabAction = action.tabs[tabId] || (action.tabs[tabId] = {})
    tabAction.text = text
    this.hostTexts.add(tabAction)
    this.onUpdate()
  }

  // Orivon patch (UPSTREAM.md patch 93): the host's own badge text stays: it follows the new document's requests,
  // which start before the document commits.
  private clearTabValues(tabId: number): void {
    for (const [, action] of this.actionMap) {
      const held = action.tabs[tabId]
      if (!held) continue
      delete action.tabs[tabId]
      if (this.hostTexts.has(held) && held.text !== undefined) {
        const kept: ExtensionAction = { text: held.text }
        this.hostTexts.add(kept)
        action.tabs[tabId] = kept
      }
    }
    this.onUpdate()
  }

  // TODO: Make private for v4 major release.
  removeActions(extensionId: string) {
    if (this.actionMap.has(extensionId)) {
      this.actionMap.delete(extensionId)
    }

    this.onUpdate()
  }

  // Orivon patch (UPSTREAM.md, patch 32): chrome.runtime.getContexts()'s
  // POPUP entry, for the one extension whose popup is currently open --
  // Chrome allows only one open popup at a time session-wide, matching
  // `this.popup` already being a single field, not a map.
  getOpenPopup(): { extensionId: string; webContents: Electron.WebContents; tabId: number } | undefined {
    if (!this.popup || this.popup.isDestroyed()) return undefined
    const { webContents } = this.popup
    if (webContents.isDestroyed()) return undefined
    // Orivon patch (UPSTREAM.md patch 76): -1, Chrome's "not hosted in a tab", for a popup opened with no tab.
    return { extensionId: this.popup.extensionId, webContents, tabId: this.popupTabId ?? -1 }
  }

  private getPopupUrl(extensionId: string, tabId: number | undefined) {
    const action = this.getAction(extensionId)
    const tabPopupValue = tabId === undefined ? undefined : action.tabs[tabId]?.popup
    const actionPopupValue = action.popup

    let popupPath: string | undefined

    if (typeof tabPopupValue !== 'undefined') {
      popupPath = tabPopupValue
    } else if (typeof actionPopupValue !== 'undefined') {
      popupPath = actionPopupValue
    }

    if (!popupPath) return undefined

    // Orivon patch: only a URL under THIS extension's own
    // chrome-extension://<extensionId>/ origin is ever returned -- a
    // relative popup path (the common case: default_popup/setPopup almost
    // always set one) resolves against that origin exactly as before, but
    // an ABSOLUTE popupPath naming a different origin (file:, data:, an
    // http(s) page, or another extension's chrome-extension://<id>/) is now
    // refused instead of resolved and returned as-is. PopupView.load()
    // hands whatever this returns straight to a main-process loadURL, with
    // no pass through extension-url-policy.ts at all -- before this patch,
    // any extension whose page called chrome.action.setPopup could point
    // its own toolbar button at an arbitrary URL of its choosing.
    let url: string | undefined
    try {
      const resolved = new URL(popupPath, `chrome-extension://${extensionId}/`)
      if (resolved.protocol === 'chrome-extension:' && resolved.hostname === extensionId) {
        url = resolved.href
      }
    } catch {}

    return url
  }

  // TODO: Make private for v4 major release.
  processExtension(extension: Electron.Extension) {
    const defaultAction = getBrowserActionDefaults(extension)
    if (defaultAction) {
      const action = this.getAction(extension.id)
      Object.assign(action, defaultAction)
    }
  }

  private visibleActions(): Array<[string, ExtensionActionStore]> {
    const entries = Array.from(this.actionMap.entries())
    const shown = gActionVisibilityCheck ? entries.filter(([id]) => gActionVisibilityCheck!(id)) : entries
    // Orivon patch (UPSTREAM.md patch 46): by extension name, so the toolbar keeps one order
    // whatever order the extensions finished loading in.
    const nameOf = (id: string): string => this.extensionNameOf(id)
    return shown
      .map((entry, index) => ({ entry, index, name: nameOf(entry[0]) }))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }) || a.index - b.index)
      .map(({ entry }) => entry)
  }

  private extensionNameOf(id: string): string {
    const sessionExtensions = this.ctx.session.extensions || this.ctx.session
    const name = sessionExtensions.getExtension?.(id)?.name
    return typeof name === 'string' ? name : ''
  }

  // Orivon patch (UPSTREAM.md patch 46): the toolbar list for Orivon's own
  // chrome, without any icon data.
  listActions(): Array<{ id: string; title: string; hasPopup: boolean }> {
    return this.visibleActions().map(([id, details]) => ({
      id,
      title: details.title ?? '',
      hasPopup: typeof details.popup === 'string' && details.popup !== '',
    }))
  }

  // Orivon patch (UPSTREAM.md patch 51): every extension that has an action,
  // pinned or not (`listActions` leaves the hidden ones out), with the badge
  // text it shows for `tabId` (the action's own when none is set for that
  // tab) and the title for that tab. Orivon's Extensions menu lists these.
  listAllActions(
    tabId?: number,
  ): Array<{ id: string; title: string; hasPopup: boolean; badge: string }> {
    return Array.from(this.actionMap.entries()).map(([id, details]) => {
      const forTab = tabId === undefined ? undefined : details.tabs[tabId]
      const popup = forTab?.popup ?? details.popup
      return {
        id,
        title: forTab?.title ?? details.title ?? '',
        hasPopup: typeof popup === 'string' && popup !== '',
        badge: forTab?.text ?? details.text ?? '',
      }
    })
  }

  // Orivon patch (UPSTREAM.md patch 46): a click on `extensionId`'s action
  // in `window`, started by Orivon's own trusted code (a menu entry, a
  // shortcut): counted as an invocation exactly like a toolbar click, and
  // acting on what is in front of `window` as one does (patch 76).
  activateFromMain(extensionId: string, window: Electron.BaseWindow, anchor: Electron.Rectangle): void {
    if (window.isDestroyed()) return
    this.activateClick({ eventType: 'click', extensionId, tabId: -1, anchorRect: anchor }, true, window)
  }

  // Orivon patch (UPSTREAM.md patch 46): public onUpdate(), for state that
  // changes the toolbar list without an extension call (visibility).
  notifyChanged(): void {
    this.onUpdate()
  }

  /** Orivon patch (UPSTREAM.md patch 65): the window a toolbar page belongs to, when the host says. */
  private windowOfSender(sender: Electron.WebContents): Electron.BaseWindow | undefined {
    return this.ctx.store.impl.windowOf?.(sender)
  }

  private getState(event?: ExtensionEvent) {
    // Orivon patch (UPSTREAM.md patch 96): every extension's toolbar state, for a toolbar alone.
    if (event !== undefined) refuseExtension(event, 'getState')
    // Get state without icon data.
    const actions = this.visibleActions().map(([id, details]) => {
      const { icon, tabs, ...rest } = details

      const tabsInfo: { [key: string]: any } = {}

      for (const tabId of Object.keys(tabs)) {
        // Orivon patch: `?? {}` -- noUncheckedIndexedAccess, tabId is
        // always one of this same object's own keys, so this fallback
        // never actually applies.
        const { icon, ...rest } = tabs[tabId] ?? {}
        tabsInfo[tabId] = rest
      }

      return {
        id,
        tabs: tabsInfo,
        // Orivon patch (UPSTREAM.md patch 46): the first letter of the extension's name, the
        // tile drawn when the action has no icon.
        letter: Array.from(this.extensionNameOf(id).trim())[0]?.toUpperCase() ?? '',
        ...rest,
      }
    })

    // Orivon patch (UPSTREAM.md patch 65): each toolbar shows its own window's active tab.
    const ownWindow = event?.type === 'frame' ? this.windowOfSender(event.sender) : undefined
    const activeTab = ownWindow
      ? this.ctx.store.getActiveTabFromWindow(ownWindow)
      : this.ctx.store.getActiveTabOfCurrentWindow()
    return { activeTabId: activeTab?.id, actions }
  }

  // Orivon patch (UPSTREAM.md, patch 33):
  // `browser-action.ts`'s own chrome-view preload (`injectBrowserAction`'s
  // `activate()`) calls this EXCLUSIVELY through `crx-msg-remote` -- no
  // extension code, real Chrome or otherwise, is ever meant to reach this
  // handler at all. `event.extension` is the verified signal for which
  // channel a call arrived on: `router.ts`'s `onRemoteMessage` always
  // passes `extensionId: undefined` (so `event.extension` is undefined for
  // EVERY remote call, `setRemoteMessageSenderCheck`'s own
  // `isFromChromeView` gate is what makes that path trustworthy), while
  // `onRouterMessage` (local `crx-msg`) resolves it from the caller's own
  // VERIFIED extension id. Before this fix, a plain extension page could
  // call `browserAction.activate` directly over `crx-msg` with a
  // `details.extensionId`/`details.tabId` of its own choosing -- fields
  // inside the RPC payload, never checked against the caller's real
  // identity -- and open another extension's popup, or fire
  // `browserAction.onClicked` for a tab it has no access to. Refusing
  // every LOCAL call outright closes that route entirely, and is also
  // exactly why `activateClick`'s own invocation recording below only ever
  // runs for a call that reaches here at all: `chrome.action.openPopup()`
  // (no click, no gesture) calls `activateClick` directly, bypassing this
  // handler -- see `openPopup`'s own doc for why that call must still open
  // the popup but never record an invocation.
  private activate({ type, sender, extension }: ExtensionEvent, details: ActivateDetails) {
    if (type != 'frame') return
    if (extension !== undefined) {
      throw new Error(
        `browserAction.activate refused: '${extension.id}' called it directly, not through a real toolbar click.`,
      )
    }
    const { eventType, extensionId, tabId } = details

    d(
      `activate [eventType: ${eventType}, extensionId: '${extensionId}', tabId: ${tabId}, senderId: ${sender?.id}]`,
    )

    switch (eventType) {
      case 'click':
        // `true`: this call only ever reaches here once the guard above
        // has confirmed it came from the real chrome view over
        // crx-msg-remote, i.e. a genuine toolbar click.
        this.activateClick(details, true, this.windowOfSender(sender))
        break
      case 'contextmenu':
        this.activateContextMenu(details)
        break
      default:
        console.debug(`Ignoring unknown browserAction.activate event '${eventType}'`)
    }
  }

  private activateClick(
    details: ActivateDetails,
    recordInvocation: boolean = false,
    ownWindow?: Electron.BaseWindow,
  ) {
    const { extensionId, tabId, anchorRect, alignment } = details

    if (this.popup) {
      const toggleExtension = !this.popup.isDestroyed() && this.popup.extensionId === extensionId
      this.popup.destroy()
      this.popup = undefined
      this.popupTabId = undefined
      if (toggleExtension) {
        d('skipping activate to close popup')
        return
      }
    }

    // Orivon patch (UPSTREAM.md patches 65 and 76): with the clicked toolbar's own window known, the click
    // acts on what is in front of that window now -- the `tabId` the toolbar holds may be a tab since closed or
    // switched away from -- and a page no extension instance tracks (an Orivon page, a tab of a session no
    // extension is in) is no tab: the popup opens with none, as Chrome's does over its own pages. Another
    // instance's tab in front is not this instance's to act on. Only with no window known is `tabId` read, else
    // the last focused window's front tab.
    const window = ownWindow && !ownWindow.isDestroyed() ? ownWindow : undefined
    let tab: Electron.WebContents | undefined
    if (window) {
      const front = this.frontOf(window)
      if (!front) throw new Error(`Unable to get active tab`)
      tab = front.tab
    } else {
      tab = tabId >= 0 ? this.ctx.store.getTabById(tabId) : this.ctx.store.getActiveTabOfCurrentWindow()
      if (!tab) throw new Error(`Unable to get active tab`)
    }
    const targetWindow = window ?? (tab ? this.ctx.store.tabToWindow.get(tab) : undefined)

    // Orivon patch (UPSTREAM.md, patch 33): a real toolbar click IS
    // an invocation, whether or not it opens a popup -- both branches below
    // count. `recordInvocation` is false for `openPopup`'s own call (no
    // click, no gesture -- see its own doc) and true only for the one
    // caller that already proved this is a real click (`activate`, above).
    if (recordInvocation) {
      // Patch 76: an invocation is of a tab, and there may be none.
      if (tab) gTabCaptureInvocationRecorder?.(extensionId, tab)
      // Orivon patch (UPSTREAM.md patch 46): handled elsewhere, no popup. Patch 70: only for a
      // counted click; `chrome.action.openPopup()` is no click, so it always opens the popup.
      if (targetWindow && gActionClickInterceptor?.(extensionId, tab, targetWindow)) return
    }

    const popupUrl = this.getPopupUrl(extensionId, tab?.id)

    if (popupUrl) {
      if (!targetWindow) {
        throw new Error('Unable to get BrowserWindow from active tab')
      }

      this.popup = new PopupView({
        extensionId,
        session: this.ctx.session,
        parent: targetWindow,
        url: popupUrl,
        anchorRect,
        alignment,
      })
      this.popupTabId = tab?.id

      d(`opened popup: ${popupUrl}`)

      this.ctx.emit('browser-action-popup-created', this.popup)
    } else if (tab) {
      d(`dispatching onClicked for ${extensionId}`)

      const tabDetails = this.ctx.store.tabDetailsCache.get(tab.id)
      const extensions = this.ctx.session.extensions || this.ctx.session
      const visible = tabDetails && tabAsInvoked(extensions.getExtension(extensionId), tabDetails)
      this.ctx.router.sendEvent(extensionId, 'browserAction.onClicked', visible)
    } else {
      // Orivon patch (UPSTREAM.md patch 76): onClicked carries the tab clicked on; there is none.
      d(`no popup and no tab: not dispatching onClicked for ${extensionId}`)
    }
  }

  /**
   * Orivon patch (UPSTREAM.md patch 76): what a click in `window` acts on. `{ tab }` is the tab of this
   * instance in front there, or none when the page in front is one no instance tracks (the host answers
   * through `impl.frontTracked`). `undefined` when the page in front is a tab of another instance.
   */
  private frontOf(window: Electron.BaseWindow): { tab: Electron.WebContents | undefined } | undefined {
    const tab = this.ctx.store.getActiveTabFromWindow(window)
    if (tab) return { tab }
    return this.ctx.store.impl.frontTracked?.(window) ? undefined : { tab: undefined }
  }

  private activateContextMenu(details: ActivateDetails) {
    const { extensionId, anchorRect } = details

    const sessionExtensions = this.ctx.session.extensions || this.ctx.session
    const extension = sessionExtensions.getExtension(extensionId)
    if (!extension) {
      throw new Error(`Unregistered extension '${extensionId}'`)
    }

    const manifest = getExtensionManifest(extension)

    // Orivon patch (UPSTREAM.md patch 50): Orivon's own menu, when it set one.
    if (gActionMenuBuilder) {
      const own = Menu.buildFromTemplate(
        gActionMenuBuilder(extensionId, this.ctx.store.buildMenuItems(extensionId, 'browser_action'), this.ctx.session),
      )
      own.popup({
        x: Math.floor(anchorRect.x),
        y: Math.floor(anchorRect.y + anchorRect.height),
      })
      return
    }

    const menu = new Menu()
    const append = (opts: Electron.MenuItemConstructorOptions) => menu.append(new MenuItem(opts))
    const appendSeparator = () => menu.append(new MenuItem({ type: 'separator' }))

    append({
      label: extension.name,
      click: () => {
        const homePageUrl =
          manifest.homepage_url || `https://chrome.google.com/webstore/detail/${extension.id}`
        this.ctx.store.createTab({ url: homePageUrl }).catch((error: unknown) => { console.error('[extensions] opening an extension page failed:', error) })
      },
    })

    appendSeparator()

    // TODO(mv3): need to build 'action' menu items?
    const contextMenuItems: MenuItem[] = this.ctx.store.buildMenuItems(
      extensionId,
      'browser_action',
    )
    if (contextMenuItems.length > 0) {
      contextMenuItems.forEach((item) => menu.append(item))
      appendSeparator()
    }

    const optionsPage = manifest.options_page || manifest.options_ui?.page
    const optionsPageUrl = optionsPage ? getExtensionUrl(extension, optionsPage) : undefined

    append({
      label: 'Options',
      enabled: typeof optionsPageUrl === 'string',
      click: () => {
        this.ctx.store.createTab({ url: optionsPageUrl }).catch((error: unknown) => { console.error('[extensions] opening an extension page failed:', error) })
      },
    })

    if (process.env.NODE_ENV === 'development' && process.env.DEBUG) {
      append({
        label: 'Remove extension',
        click: () => {
          d(`removing extension "${extension.name}" (${extension.id})`)
          sessionExtensions.removeExtension(extension.id)
        },
      })
    }

    menu.popup({
      x: Math.floor(anchorRect.x),
      y: Math.floor(anchorRect.y + anchorRect.height),
    })
  }

  // chrome.action.openPopup() is a real, legitimate extension API
  // (no toolbar click, no gesture, callable from a service worker) --
  // refusing it is not the fix. What it must never do is count as a
  // tabCapture invocation: `activateClick` below is called directly,
  // skipping `activate`'s own remote-only guard, with NO `recordInvocation`
  // argument (defaults false), the same call shape `activate` itself uses
  // only once it has confirmed a real click.
  private openPopup = async (event: ExtensionEvent, options?: chrome.action.OpenPopupOptions) => {
    const window =
      typeof options?.windowId === 'number'
        ? this.ctx.store.getWindowById(options.windowId)
        : this.ctx.store.getCurrentWindow()
    if (!window || window.isDestroyed()) {
      d('openPopup: window %d destroyed', window?.id)
      return
    }

    // Orivon patch (UPSTREAM.md patch 76): a window whose front page no instance tracks gets the popup
    // with no tab; one whose front is another instance's tab gets none from this one.
    if (!this.frontOf(window)) return

    // Orivon patch (UPSTREAM.md patch 69): the embedder says where the action's icon is.
    let anchorRect: Electron.Rectangle | undefined
    try {
      anchorRect = await gOpenPopupAnchor?.(event.extension.id, window)
    } catch (error) {
      d('openPopup: the anchor lookup failed: %O', error)
    }
    if (window.isDestroyed()) return
    // Patch 76: the page in front may have changed while the anchor was measured.
    if (!this.frontOf(window)) return

    if (anchorRect === undefined) {
      // Orivon patch: `?? 0` -- noUncheckedIndexedAccess types a
      // destructured array element as possibly undefined; getSize() always
      // returns a 2-element tuple, so this fallback never actually applies.
      const [width = 0] = window.getSize()
      const anchorSize = 64
      anchorRect = { x: width - anchorSize, y: 0, width: anchorSize, height: anchorSize }
    }

    // `activateClick` reads what is in front of `window` itself (patch 76).
    this.activateClick(
      { eventType: 'click', extensionId: event.extension.id, tabId: -1, anchorRect },
      false,
      window,
    )
  }

  private onUpdate() {
    if (this.queuedUpdate) return
    this.queuedUpdate = true
    queueMicrotask(() => {
      this.queuedUpdate = false
      if (this.observers.size === 0) return
      d(`dispatching update to ${this.observers.size} observer(s)`)
      Array.from(this.observers).forEach((observer) => {
        if (!observer.isDestroyed()) {
          observer.send?.('browserAction.update')
        }
      })
    })
  }
}
