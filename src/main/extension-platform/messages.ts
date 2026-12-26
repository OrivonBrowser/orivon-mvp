// The messages between an extension's pages and workers, the toolbar, and the main process. Constants and types only: the
// preload scripts import this file too.

/** Invoked by a page or worker: (extension id, call name, ...arguments). */
export const EXTENSION_CALL_CHANNEL = 'orivon-extensions:call'
/** Invoked by the toolbar: (session name, call name, ...arguments). */
export const TOOLBAR_CALL_CHANNEL = 'orivon-extensions:toolbar-call'
/** Sent by a page or worker when its first listener of an event is added: (extension id, event name). */
export const EXTENSION_LISTEN_CHANNEL = 'orivon-extensions:listen'
/** Sent when its last listener of an event is gone: (extension id, event name). */
export const EXTENSION_UNLISTEN_CHANNEL = 'orivon-extensions:unlisten'
/** Sent to a toolbar that watches: its buttons changed. No arguments. */
export const TOOLBAR_CHANGED_CHANNEL = 'orivon-extensions:toolbar-changed'

/** The channel an event reaches a page or worker on, with the event's own arguments. */
export function eventChannel (event: string): string {
  return `orivon-extensions:event:${event}`
}

/** The session name that stands for the sender's own session. */
export const OWN_SESSION = '_self'

/** The calls of the toolbar. */
export const TOOLBAR_CALLS = { state: 'state', press: 'press', watch: 'watch', unwatch: 'unwatch' } as const

export interface ActionValues {
  title?: string
  popup?: string
  /** The badge. */
  text?: string
  /** The badge's colour, as CSS writes it. */
  color?: string
  /** When the icon last changed, in milliseconds; absent while it is the manifest's. */
  iconModified?: number
}

/** One button: the general values, and over them those of single tabs. */
export interface ToolbarAction extends ActionValues {
  id: string
  /** Shown when there is no icon. */
  letter: string
  tabs: Record<number, ActionValues>
}

export interface ToolbarState {
  /** The tab in front of the toolbar's window, when it is one of the session asked. */
  activeTabId?: number
  actions: ToolbarAction[]
}

export interface ToolbarPress {
  kind: 'click' | 'contextmenu'
  extensionId: string
  /** The tab the button shows values for; -1 for none. */
  tabId: number
  anchor: { x: number, y: number, width: number, height: number }
  alignment?: string
}

/** `crx://extension-icon/<extension id>/<size>/2?tabId=<id or -1>&partition=<session name>[&t=<iconModified>]` */
export const ICON_HOST = 'extension-icon'
