// A tab asks to come to the front after a click on its notification (../../preload/notification-focus.ts, which sees
// the click; main is told nothing of it). Main holds the rest of the rule: a tab's own top page, on a site the person
// lets notify, at most once a second. No `electron` import: the installer supplies the calls.
import { originFromUrl } from '../../broker/policy/origin.js'

export interface NotificationFocusDeps<T extends object> {
  /** The tab's address when `sender` is a tab and the message came from its top frame, or null. */
  readonly topTabUrl: (sender: T) => string | null
  /** Whether the person lets the origin show notifications. */
  readonly allowed: (origin: string) => boolean
  /** Shows the tab in front, in its window, and raises the window. */
  readonly bringForward: (sender: T) => void
  readonly now?: () => number
}

const GAP_MS = 1000

export function createNotificationFocus<T extends object> (deps: NotificationFocusDeps<T>): (sender: T) => void {
  const clock = deps.now ?? Date.now
  const last = new WeakMap<T, number>()
  return (sender) => {
    const origin = originFromUrl(deps.topTabUrl(sender) ?? '')
    if (origin === null || !deps.allowed(origin)) return
    const at = last.get(sender)
    if (at !== undefined && clock() - at < GAP_MS) return
    last.set(sender, clock())
    deps.bringForward(sender)
  }
}
