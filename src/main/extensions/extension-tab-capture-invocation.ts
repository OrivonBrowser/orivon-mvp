import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { clearInvocation, recordInvocation } from './extension-tab-invocation.js'
import { committedPageUrl } from '../sessions/top-frame-origin.js'

/** Tabs a (extensionId, tab) pair already has its clear-on-navigate/
 * clear-on-close listeners attached for -- recordTabCaptureInvocation runs
 * on every toolbar click, and a person can click the same extension's
 * action on the same tab many times over a long-lived tab's life; without
 * this, each click would add another pair of listeners that never comes
 * off, an unbounded leak on that WebContents. recordInvocation/
 * clearInvocation are themselves idempotent Set operations, so only the
 * listener wiring needs the guard. */
const wiredInvocations = new WeakMap<WebContents, Set<string>>()

/** browser-action.ts's activateClick calls this on every toolbar click --
 * extension-tab-invocation.ts's own ledger says why this exists at all
 * (Chrome's tabCapture rule). Cleared the moment the tab navigates to a
 * different origin or is closed, mirroring activeTab's own real lifetime.
 * The origin measured against is that of the document the tab holds at the
 * click, never of an address it is still loading. */
export function recordTabCaptureInvocation (extensionId: string, tab: WebContents): void {
  // Captured once, here, while `tab` is definitely alive (a real toolbar
  // click just happened on it) -- `clear` reads THIS value, never `tab.id`
  // again. A real `WebContents` throws "Object has been destroyed" reading
  // almost any property once destroyed, `.id` included; `clear` runs from
  // inside the tab's own `'destroyed'` listener below, which fires exactly
  // when that is already true.
  const tabId = tab.id
  recordInvocation(extensionId, tabId)

  const wired = wiredInvocations.get(tab) ?? new Set<string>()
  wiredInvocations.set(tab, wired)
  if (wired.has(extensionId)) return
  wired.add(extensionId)

  const grantedOrigin = originFromUrl(committedPageUrl(tab))
  const clear = (): void => { clearInvocation(extensionId, tabId) }
  const onNavigate = (): void => {
    if (tab.isDestroyed() || originFromUrl(committedPageUrl(tab)) === grantedOrigin) return
    clear()
    tab.removeListener('destroyed', clear)
    tab.removeListener('did-navigate', onNavigate)
    wired.delete(extensionId)
  }
  tab.once('destroyed', clear)
  tab.on('did-navigate', onNavigate)
}
