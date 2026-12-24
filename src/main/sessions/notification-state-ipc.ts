// What a tab's page reads of its own notification permission. Electron's permission check can only say true or false, so
// `Notification.permission` and `permissions.query` both read `denied` for a site nobody has decided about, and a page
// that checks first never asks. The tab's preload asks here, synchronously, when the page reads the property and the
// engine says `denied` (../../preload/notification-focus.ts); `permissions.query` is answered through the per-site
// registry (./permission-query-ipc.ts). The origin is the sender frame's own, and the message holds nothing.
import type { IpcMainEvent, WebContents } from 'electron'
import { NOTIFICATION_STATE_CHANNEL } from '../channels.js'
import type { NotificationState } from './site-notifications.js'
import type { QueryState, SiteAsks } from './site-asks.js'
import { topFrameOrigin } from './top-frame-origin.js'

/** The Permissions API's word for each. */
const QUERIED: Record<NotificationState, QueryState> = { granted: 'granted', denied: 'denied', default: 'prompt' }

export interface NotificationStateDeps {
  ipc: { on: (channel: string, listener: (event: IpcMainEvent) => void) => void }
  asks: Pick<SiteAsks, 'add'>
  /** Only a tab is answered: an embed and an extension's page read what the engine says. */
  isTab: (contents: WebContents) => boolean
  state: (origin: string) => NotificationState
}

export function registerNotificationState ({ ipc, asks, isTab, state }: NotificationStateDeps): void {
  ipc.on(NOTIFICATION_STATE_CHANNEL, (event) => {
    // A synchronous send waits for a return value: every path sets one.
    let answer: NotificationState | null = null
    try {
      const origin = topFrameOrigin(event)
      if (origin !== undefined && isTab(event.sender)) answer = state(origin)
    } catch (error) {
      console.error('[notifications] the permission could not be read', error)
    }
    event.returnValue = answer
  })
  asks.add({
    name: 'notifications',
    query: (contents, permission, origin) => permission === 'notifications' && isTab(contents) ? QUERIED[state(origin)] : undefined
  })
}
