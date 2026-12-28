// A tab's page that stops answering, and the moment it answers again, as one line of main's log each: the sad-tab
// card is gone once the page recovers, so without these lines nothing says a hang happened or how long it lasted.
import type { WebContents } from 'electron'
import { responsiveLine, unresponsiveLine } from '../tab-log-lines.js'

/** `waitingOnDialog` is true while the page is blocked on its own alert, which is the person's turn and not a hang. */
export function logResponsiveness (wc: WebContents, waitingOnDialog: () => boolean, privateWindow: () => boolean, now: () => number = Date.now): void {
  let since: number | undefined
  wc.on('unresponsive', () => {
    if (wc.isDestroyed() || since !== undefined || waitingOnDialog()) return
    since = now()
    console.warn(unresponsiveLine(wc.getURL(), privateWindow()))
  })
  wc.on('responsive', () => {
    if (wc.isDestroyed() || since === undefined) return
    const hungMs = now() - since
    since = undefined
    console.warn(responsiveLine(wc.getURL(), hungMs, privateWindow()))
  })
}
