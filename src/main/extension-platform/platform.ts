// The extension platform of one session: the record of its tabs, the messages of its extensions, and the `chrome.*` calls
// the main process answers. The shell makes one for each session that holds extensions, before the first of them loads.
import { existsSync } from 'node:fs'
import type { BaseWindow, ContextMenuParams, MenuItem, Rectangle, Session, WebContents } from 'electron'
import { installAction } from './apis/action.js'
import { installCommands } from './apis/commands.js'
import { installContextMenus } from './apis/context-menus.js'
import { installCookies } from './apis/cookies.js'
import { installNotifications } from './apis/notifications.js'
import { installOffscreen } from './apis/offscreen.js'
import { installRuntime } from './apis/runtime.js'
import { installTabCapture } from './apis/tab-capture.js'
import { installTabs } from './apis/tabs.js'
import { installWebNavigation } from './apis/web-navigation.js'
import { installWindows } from './apis/windows.js'
import { createCallerWindow } from './caller-window.js'
import { createMessageRouter } from './message-router.js'
import { OWN_SESSION } from './messages.js'
import { extensionPolicy } from './policy.js'
import { createTabRecord } from './tab-record.js'
import type { Commands, ContextMenus, ExtensionPopup, ListedAction, MessageRouter, PlatformCore, PlatformOptions, TabRecord, ToolbarActions, WebNavigation } from './types.js'

const platforms = new WeakMap<Session, ExtensionPlatform>()

export class ExtensionPlatform {
  /** For the browser's own `chrome.*` calls: they are registered beside the platform's, and take the place of one with the same name. */
  readonly router: MessageRouter
  readonly #session: Session
  readonly #record: TabRecord
  readonly #navigation: WebNavigation
  readonly #commands: Commands
  readonly #menus: ContextMenus
  readonly #actions: ToolbarActions
  readonly #popupListeners: Array<(popup: ExtensionPopup) => void> = []

  constructor (options: PlatformOptions) {
    const { session, preloadPath, ...host } = options
    if (platforms.has(session)) throw new Error('this session has an extension platform already')
    platforms.set(session, this)
    this.#session = session
    this.router = createMessageRouter(session)
    this.#record = createTabRecord(session, host)
    const core: PlatformCore = { session, host, record: this.#record, router: this.router }

    // The parts read each other's answers, so the order is theirs: a tab's details before all that shows them.
    let actions: ToolbarActions | undefined
    const callerWindow = createCallerWindow(core, (contents) => actions?.popupParentOf(contents))
    const details = installTabs(core, callerWindow)
    installWindows(core, details, callerWindow)
    this.#navigation = installWebNavigation(core)
    installCookies(core)
    installNotifications(core)
    this.#commands = installCommands(core, details)
    this.#menus = installContextMenus(core, details)
    const offscreen = installOffscreen(core)
    installTabCapture(core, offscreen)
    this.#actions = actions = installAction(core, details, this.#menus, (popup) => { for (const listener of this.#popupListeners) listener(popup) })
    installRuntime(core, offscreen, actions)

    if (!existsSync(preloadPath)) console.error(`[extensions] the script for extension pages is missing: ${preloadPath}`)
    for (const type of ['frame', 'service-worker'] as const) {
      try {
        session.registerPreloadScript({ id: `orivon-extensions-${type}`, type, filePath: preloadPath })
      } catch (error) {
        console.error(`[extensions] could not register the ${type} script:`, error)
      }
    }
  }

  static of (session: Session): ExtensionPlatform | undefined {
    return platforms.get(session)
  }

  /** Answers the icons of the toolbar's buttons on the session the toolbar's page runs in. */
  static serveIcons (toolbarSession: Session): void {
    if (toolbarSession.protocol.isProtocolHandled('crx')) toolbarSession.protocol.unhandle('crx')
    toolbarSession.protocol.handle('crx', async (request) => {
      if (!URL.canParse(request.url)) return new Response('Invalid URL', { status: 404 })
      const address = new URL(request.url)
      const name = address.searchParams.get('partition') ?? OWN_SESSION
      const platform = platforms.get(name === OWN_SESSION ? toolbarSession : extensionPolicy().sessionNamed(name))
      if (platform === undefined) return new Response('No extensions in this session', { status: 404 })
      return await platform.#actions.icon(address)
    })
  }

  /** Runs for each popup as soon as its page exists, before the page loads. */
  onPopupCreated (listener: (popup: ExtensionPopup) => void): void {
    this.#popupListeners.push(listener)
  }

  addTab (tab: WebContents, window: BaseWindow): void {
    this.#own(tab)
    this.#record.add(tab, window)
  }

  /** The tab now shows in `window` and stays the same tab. */
  moveTab (tab: WebContents, window: BaseWindow): void {
    this.#own(tab)
    this.#record.move(tab, window)
  }

  removeTab (tab: WebContents): void {
    this.#own(tab)
    this.#record.remove(tab)
  }

  selectTab (tab: WebContents): void {
    this.#own(tab)
    this.#record.select(tab)
  }

  /** No tab of this session is in front of `window` now. */
  clearActiveTab (window: BaseWindow): void {
    this.#record.clearFront(window)
  }

  navigationTargetCreated (source: WebContents, target: WebContents, url: string): void {
    this.#navigation.targetCreated(source, target, url)
  }

  /** What extensions add to the menu of a right-click in `tab`; nothing for a tab of another session. */
  getContextMenuItems (tab: WebContents, params: ContextMenuParams): MenuItem[] {
    return !tab.isDestroyed() && tab.session === this.#session ? this.#menus.pageItems(tab, params) : []
  }

  /** Puts a badge on the extension's button for one tab, as the browser's own doing. */
  setBadgeText (extensionId: string, tabId: number, text: string): void {
    this.#actions.setBadgeText(extensionId, tabId, text)
  }

  listActions (): ListedAction[] {
    return this.#actions.list()
  }

  listAllActions (tabId?: number): Array<ListedAction & { readonly badge: string }> {
    return this.#actions.listAll(tabId)
  }

  activateAction (extensionId: string, window: BaseWindow, anchor: Rectangle): void {
    this.#actions.activate(extensionId, window, anchor)
  }

  notifyActionsChanged (): void {
    this.#actions.notifyChanged()
  }

  /** `chrome.commands.onCommand(name, tab)` in one extension. */
  sendCommand (extensionId: string, name: string, tab: WebContents | undefined): void {
    this.#commands.send(extensionId, name, tab)
  }

  // A destroyed tab cannot be asked its session; the record drops or ignores it by itself.
  #own (tab: WebContents): void {
    if (!tab.isDestroyed() && tab.session !== this.#session) throw new TypeError('the tab belongs to another session than this extension platform')
  }
}
