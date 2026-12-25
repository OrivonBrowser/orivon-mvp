// What a page writes to its own address (`pushState`, `replaceState`, a fragment) while the view it is in is being replaced by
// one that loads the same page: a search sent just then. Both moments of the swap are followed, the wait for the old page's
// sessionStorage and the time the old page still runs after the new view is made. Electron-free beyond the types.
import type { NavigationReferrer } from './navigation-referrer.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import type { WebContents } from 'electron'

/** Whether `contents` commits a new document from now until `stop`: an address that changes without one was written by the page in place. */
export function watchNewDocument (contents: WebContents): { replaced: () => boolean, stop: () => void } {
  let replaced = false
  const onCommit = (): void => { replaced = true }
  contents.once('did-navigate', onCommit)
  return { replaced: () => replaced, stop: () => { contents.removeListener('did-navigate', onCommit) } }
}

/**
 * Sends `to`, the view that is loading `target`, on to the last address of the same origin that the page in `from` writes before
 * it is gone. Once, when `from` leaves its document or `to` commits, whichever is first: a page that writes in a loop holds nothing
 * back. Nothing is sent once `to` has been sent elsewhere, or `isCurrent` says the tab has another view.
 */
export function followLastMove (from: WebContents, to: WebContents, target: string, referrer: NavigationReferrer | undefined, isCurrent: () => boolean): void {
  const origin = originFromUrl(target)
  let last: string | undefined
  const onMove = (_event: unknown, url: string, isMainFrame: boolean): void => {
    if (isMainFrame && originFromUrl(url) === origin) last = url
  }
  const onStart = (details: { isMainFrame: boolean, isSameDocument: boolean, url: string }): void => {
    if (details.isMainFrame && !details.isSameDocument && details.url !== target) stop()
  }
  const stop = (): void => {
    from.removeListener('did-navigate-in-page', onMove)
    from.removeListener('did-navigate', send)
    from.removeListener('destroyed', send)
    to.removeListener('did-navigate', send)
    to.removeListener('did-start-navigation', onStart as never)
  }
  const send = (): void => {
    stop()
    if (last === undefined || last === target || to.isDestroyed() || !isCurrent()) return
    void to.loadURL(last, referrer === undefined ? undefined : { httpReferrer: referrer }).catch(() => {})
  }
  from.on('did-navigate-in-page', onMove)
  from.once('did-navigate', send)
  from.once('destroyed', send)
  to.once('did-navigate', send)
  to.on('did-start-navigation', onStart as never)
}
