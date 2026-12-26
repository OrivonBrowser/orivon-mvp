// The shapes the extension platform is built from: what the shell supplies, what each part offers the others, and what
// travels between them. Types only, so any part and any test can import it without a running browser.
import type {
  BaseWindow, ContextMenuParams, Extension, MenuItem, Rectangle, ServiceWorkerMain, Session, WebContents, WebContentsView
} from 'electron'

/** One tab as `chrome.tabs` describes it, before anything is hidden from the extension that asks. */
export type TabDetails = { -readonly [K in keyof chrome.tabs.Tab]: chrome.tabs.Tab[K] }

export interface CreateTabDetails {
  windowId?: number
  url?: string
  active?: boolean
}

export interface CreateWindowDetails {
  url?: string | string[]
  type?: string
  focused?: boolean
  incognito?: boolean
  left?: number
  top?: number
  width?: number
  height?: number
}

export interface UpdateWindowDetails {
  left?: number
  top?: number
  width?: number
  height?: number
  focused?: boolean
  drawAttention?: boolean
}

/** A page of an extension that is neither a tab, a popup, an offscreen document nor its worker. */
export interface SidePanelContext {
  readonly contextType: 'SIDE_PANEL'
  readonly contents: WebContents
  readonly windowId: number
}

/** What the shell does for the platform. Each is optional: a call that needs an absent one is refused. */
export interface HostCallbacks {
  createTab?: (details: CreateTabDetails) => Promise<[WebContents, BaseWindow]>
  selectTab?: (tab: WebContents, window: BaseWindow) => void
  removeTab?: (tab: WebContents, window: BaseWindow) => void
  /** Completes `details` with what only the shell knows (pinned, the icon, asleep). */
  assignTabDetails?: (details: TabDetails, tab: WebContents) => void
  /** Undefined when a window opened that extensions may not see (a private one). */
  createWindow?: (details: CreateWindowDetails) => Promise<BaseWindow | undefined>
  removeWindow?: (window: BaseWindow) => void
  windowType?: (window: BaseWindow) => 'normal' | 'popup'
  updateWindow?: (window: BaseWindow, props: UpdateWindowDetails) => void
  navigateTab?: (tab: WebContents, url: string) => void | Promise<void>
  /** The window a page that is no tab acts for: a toolbar's own page, a side panel. */
  windowOf?: (contents: WebContents) => BaseWindow | undefined
  /** Whether the page in front of `window` is a tab of some session's platform. */
  frontTracked?: (window: BaseWindow) => boolean
  /** Brings a tab that shows `url` to the front; false when there is none. */
  activateTabShowing?: (url: string) => boolean
  extensionContexts?: (extensionId: string) => SidePanelContext[]
  menuItemClicked?: (extensionId: string, tab: WebContents) => void
}

export interface PlatformOptions extends HostCallbacks {
  readonly session: Session
  /** The script that puts `chrome.*` into an extension's pages and workers. */
  readonly preloadPath: string
}

/** A call an extension made. The router has checked that the sender is a page or worker of `extension`. */
export interface ExtensionCall {
  readonly type: 'frame' | 'service-worker'
  readonly sender: WebContents | ServiceWorkerMain
  readonly extension: Extension
}

export type CallHandler = (call: ExtensionCall, ...args: any[]) => unknown

export interface HandlerOptions {
  /** The permission the extension must hold, as the browser's own record says. */
  readonly permission?: string | undefined
}

/** Carries calls and events between the extensions of one session and the main process. */
export interface MessageRouter {
  /** Answers `chrome.<name>`. A later registration of a name takes the place of the earlier one. */
  handle: (name: string, run: CallHandler, options?: HandlerOptions) => void
  /** Answers a call of the browser's own toolbar. No extension can reach a handler registered here. */
  handleToolbar: (name: string, run: (sender: WebContents, ...args: unknown[]) => unknown) => void
  /** Sends an event to one extension's listeners, or to every extension's when `extensionId` is undefined. Wakes a stopped worker; never throws. */
  send: (extensionId: string | undefined, event: string, ...args: unknown[]) => void
}

/** What changes in the record, told in the order it happens. */
export interface RecordNotices {
  'window-added': [window: BaseWindow]
  /** The tab in front of `window` is now `tab`; undefined when none of this session's is. */
  'front-changed': [window: BaseWindow, tab: WebContents | undefined]
  'tab-added': [tab: WebContents, window: BaseWindow]
  /** By id alone: the tab may be gone already. `windowClosing` when its window is going with it. */
  'tab-removed': [tabId: number, windowId: number, windowClosing: boolean]
  'tab-moved': [tab: WebContents, from: { readonly id: number }, to: BaseWindow]
  /** Another window has the person's attention; told only when it differs from the one before. */
  'window-focused': [window: BaseWindow]
  'window-closed': [windowId: number]
}

/** The tabs and windows of one session, and which tab is in front of each window. Never answers a destroyed object. */
export interface TabRecord {
  readonly tabs: () => WebContents[]
  readonly windows: () => BaseWindow[]
  readonly tabById: (id: number) => WebContents | undefined
  readonly windowById: (id: number) => BaseWindow | undefined
  readonly windowOf: (tab: WebContents) => BaseWindow | undefined
  readonly frontTab: (window: BaseWindow) => WebContents | undefined
  /** The window last focused. */
  readonly currentWindow: () => BaseWindow | undefined
  /** The last focused window that is no popup: where a tab opened without a window goes. */
  readonly lastOrdinaryWindow: () => BaseWindow | undefined
  readonly add: (tab: WebContents, window: BaseWindow) => void
  readonly move: (tab: WebContents, window: BaseWindow) => void
  readonly remove: (tab: WebContents) => void
  readonly select: (tab: WebContents) => void
  /** None of this session's tabs is in front of `window`. */
  readonly clearFront: (window: BaseWindow) => void
  readonly focusWindow: (window: BaseWindow) => void
  /** Opens a tab through the shell and records it. */
  readonly createTab: (details: CreateTabDetails) => Promise<WebContents>
  readonly createWindow: (details: CreateWindowDetails) => Promise<BaseWindow | undefined>
  readonly removeWindow: (window: BaseWindow) => void
  readonly on: <K extends keyof RecordNotices>(notice: K, listener: (...args: RecordNotices[K]) => void) => void
}

/** What every API part is given. */
export interface PlatformCore {
  readonly session: Session
  readonly host: HostCallbacks
  readonly record: TabRecord
  readonly router: MessageRouter
}

/** The window an extension's page belongs to: its tab's, its popup's, or its side panel's. Undefined for a worker or a hidden page. */
export type CallerWindow = (call: ExtensionCall) => BaseWindow | undefined

/** The tabs as `chrome.tabs` describes them. Kept whole here; what an extension is given goes through `seenBy` or `asInvoked`. */
export interface TabDetailsSource {
  /** What is known of `tab`, without asking it anything. */
  readonly cached: (tab: WebContents) => TabDetails | undefined
  /** What is known of `tab`, read now when nothing is. */
  readonly read: (tab: WebContents) => TabDetails
  /** A copy of `details` with the address, title and icon only where `extension` may see them. */
  readonly seenBy: (extension: Extension, details: TabDetails) => TabDetails
  /** The copy for an extension the person just used on this tab: `activeTab` counts too. Undefined when nothing is known of the tab. */
  readonly asInvoked: (extension: Extension, tab: WebContents) => TabDetails | undefined
}

export interface WebNavigation {
  /** A page of `source` opened `target`, a tab of its own. */
  readonly targetCreated: (source: WebContents, target: WebContents, url: string) => void
}

export interface OffscreenDocuments {
  readonly documentOf: (extensionId: string) => WebContents | undefined
}

export interface ContextMenus {
  /** The items extensions add to the menu of a right-click in `tab`. */
  readonly pageItems: (tab: WebContents, params: ContextMenuParams) => MenuItem[]
  /** The items one extension adds to the menu of its own toolbar button. */
  readonly actionItems: (extensionId: string) => MenuItem[]
}

export interface Commands {
  readonly send: (extensionId: string, name: string, tab: WebContents | undefined) => void
}

/** Where a popup goes: the toolbar rectangle it opens from, which side of it, and its size. */
export interface PopupPlacement {
  readonly anchorRect: Rectangle
  readonly alignment?: string | undefined
  readonly size: { readonly width: number, readonly height: number }
}

/** What a popup, a view no window holds yet, needs from its window. Bounds are in the window's content coordinates. */
export interface PopupHost {
  mount: (parent: BaseWindow, view: WebContentsView) => void
  unmount: (parent: BaseWindow, view: WebContentsView) => void
  place: (parent: BaseWindow, view: WebContentsView, placement: PopupPlacement) => void
  /** True while a loss of focus must not close the popup: the shell is moving focus for this popup's own extension. */
  keepOpenOnBlur?: (popup: { extensionId: string, parent: BaseWindow }) => boolean
  /** How long that hand-over lasts; the popup takes the keyboard back after it. */
  focusHandoverMs?: number | undefined
  /** The page in front of `parent` while its main frame is navigating: the popup stays open through the blur its commit causes. */
  navigationInFlight?: (parent: BaseWindow) => WebContents | undefined
}

export interface PopupRequest {
  readonly session: Session
  readonly extensionId: string
  readonly url: string
  readonly parent: BaseWindow
  readonly anchorRect: Rectangle
  readonly alignment?: string | undefined
  /** Undefined: the popup goes on top of its window by itself. */
  readonly popupHost: PopupHost | undefined
}

export interface ExtensionPopup {
  readonly extensionId: string
  readonly webContents: WebContents
  /** Undefined once the popup has closed. */
  readonly parent: BaseWindow | undefined
  readonly isDestroyed: () => boolean
  /** Closes it now; does nothing the second time. */
  readonly destroy: () => void
  /** Runs once, when it has closed for any reason. */
  readonly onClosed: (listener: () => void) => void
}

export interface ListedAction {
  readonly id: string
  readonly title: string
  readonly hasPopup: boolean
}

/** The toolbar buttons of a session's extensions: their values, clicks and popups. */
export interface ToolbarActions {
  readonly setBadgeText: (extensionId: string, tabId: number, text: string) => void
  readonly list: () => ListedAction[]
  /** Every action, hidden ones too, with the badge it shows for `tabId`. */
  readonly listAll: (tabId?: number) => Array<ListedAction & { readonly badge: string }>
  /** A click the browser itself started, counted like one on the button. */
  readonly activate: (extensionId: string, window: BaseWindow, anchor: Rectangle) => void
  readonly notifyChanged: () => void
  /** The popup that is open, and the tab it was opened on (-1 for none). */
  readonly openPopup: () => { readonly popup: ExtensionPopup, readonly tabId: number } | undefined
  readonly popupParentOf: (contents: WebContents) => BaseWindow | undefined
  /** The picture of an extension's button, for the address the toolbar asks for. */
  readonly icon: (address: URL) => Response | Promise<Response>
}
