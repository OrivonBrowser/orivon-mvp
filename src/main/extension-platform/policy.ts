// The questions the extension platform asks the browser. The browser answers them once for every session; until it does,
// every check refuses, so a part that runs before the shell exists gives nothing away.
import { session } from 'electron'
import type { BaseWindow, MenuItem, MenuItemConstructorOptions, Rectangle, Session, WebContents } from 'electron'
import type { PopupHost } from './types.js'

/** Who sent a message: the frame, or the worker, as Electron names it. */
export type MessageSource =
  | { readonly type: 'frame', readonly senderFrame: { readonly url: string } | null }
  | { readonly type: 'service-worker', readonly serviceWorker: { readonly scope: string } }

export interface ExtensionPolicy {
  /** The session a name in the toolbar's messages and icon addresses stands for. */
  sessionNamed: (partition: string) => Session
  /** Whether the sender is a page or worker of the extension the message names. */
  senderIs: (source: MessageSource, extensionId: string | undefined) => boolean
  /** Whether `sender` is the browser's own toolbar. */
  isToolbar: (sender: WebContents) => boolean
  /** Whether the extension holds a permission right now. */
  holds: (extensionId: string, permission: string) => boolean
  /** The arguments one extension receives of an event; undefined when it receives nothing. */
  filterEvent: (extensionId: string, event: string, args: readonly unknown[]) => readonly unknown[] | undefined
  /** Whether `url` matches an extension match pattern; undefined when `pattern` is none. */
  matchesPattern: (pattern: string, url: string) => boolean | undefined
  mayUseCookies: (manifest: unknown, url: string, extensionId: string) => boolean
  /** Whether the extension may see the address, title and icon of a tab. */
  maySeeTab: (manifest: unknown, url: string | undefined, extensionId: string, tabId?: number) => boolean
  /** Whether the extension may put a style into the page of a tab. The `tabs` permission is never enough. */
  mayStyleTab: (manifest: unknown, url: string | undefined, extensionId: string, tabId?: number) => boolean
  /** A click of the person on an extension's button, over `tab`. */
  recordInvocation: (extensionId: string, tab: WebContents) => void
  wasInvokedOn: (extensionId: string, tabId: number) => boolean
  /** A capture of `tabId` may now be started by the extension. */
  recordCaptureGrant: (extensionId: string, tabId: number) => void
  captureGrantUsed: (extensionId: string, tabId: number) => boolean
  /** `tab` starts being captured, or its last capture ended. */
  captureChanged: (tab: WebContents, captured: boolean) => void
  /** Whether the toolbar shows the extension's button. */
  showsAction: (extensionId: string) => boolean
  /** Runs before a counted click does anything; true when the click was used elsewhere. */
  takesClick: (extensionId: string, tab: WebContents | undefined, window: BaseWindow) => boolean
  /** The menu of a right-click on a button; undefined for the platform's own small one. */
  buildActionMenu: ((extensionId: string, items: MenuItem[], session: Session) => Array<MenuItemConstructorOptions | MenuItem>) | undefined
  /** Puts a popup into its window. No popup opens before there is one. */
  popupHost: PopupHost | undefined
  /** Where `chrome.action.openPopup()` puts the popup; undefined for the window's top right corner. */
  popupAnchor: ((extensionId: string, window: BaseWindow) => Promise<Rectangle | undefined>) | undefined
}

const refuse = (): boolean => false

const defaults = (): ExtensionPolicy => ({
  sessionNamed: (partition) => session.fromPartition(partition),
  senderIs: refuse,
  isToolbar: refuse,
  holds: refuse,
  filterEvent: () => undefined,
  matchesPattern: () => undefined,
  mayUseCookies: refuse,
  maySeeTab: refuse,
  mayStyleTab: refuse,
  recordInvocation: () => {},
  wasInvokedOn: refuse,
  recordCaptureGrant: () => {},
  captureGrantUsed: refuse,
  captureChanged: () => {},
  showsAction: () => true,
  takesClick: refuse,
  buildActionMenu: undefined,
  popupHost: undefined,
  popupAnchor: undefined
})

const current = defaults()

/** The answers in force. Read at each use: some are supplied after the platform exists. */
export function extensionPolicy (): Readonly<ExtensionPolicy> {
  return current
}

export function setExtensionPolicy (answers: Partial<ExtensionPolicy>): void {
  Object.assign(current, answers)
}

/** For tests: every answer as it is before the browser supplies one. */
export function resetExtensionPolicy (): void {
  Object.assign(current, defaults())
}
