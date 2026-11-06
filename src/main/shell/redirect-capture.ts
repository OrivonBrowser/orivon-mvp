// A tab that is opened for a page to send the browser back to an address, and the address taken from the tab's own navigation before it is
// requested: no request leaves for it, so nothing needs to listen there. Tied to Electron through the events of the tab's `WebContents`.
import type { WebContents } from 'electron'

/** A tab the browser opened and can close. */
export interface OpenedTab {
  readonly contents: WebContents
  readonly close: () => void
}

type Navigating = { readonly url: string, readonly isMainFrame?: boolean, preventDefault: () => void }

/** The three navigation events, typed for one listener: Electron types each on its own. */
interface NavigationEvents {
  on: (event: string, listener: (event: Navigating) => void) => unknown
  removeListener: (event: string, listener: (event: Navigating) => void) => unknown
}

/**
 * Waits in `tab` for its page to be sent to an address that `matches`, stops that navigation and resolves with the address; resolves with undefined
 * when the tab is closed or `signal` ends. The tab is closed when this settles. The listeners are on before any navigation can be reported, since the
 * tab is handed over in the turn it was opened in.
 *
 * Any frame of the tab that is sent to such an address is stopped, and only its main frame answers: a callback from a frame would be requested by
 * whatever listens at the address. Another tab's navigation is not seen here at all, so it is not stopped and not taken.
 */
export function captureRedirect (tab: OpenedTab, matches: (address: string) => boolean, signal: AbortSignal): Promise<string | undefined> {
  const { contents } = tab
  const navigation = contents as unknown as NavigationEvents
  return new Promise((resolve) => {
    let settled = false
    const events = ['will-navigate', 'will-redirect', 'will-frame-navigate'] as const
    const finish = (address: string | undefined): void => {
      if (settled) return
      settled = true
      signal.removeEventListener('abort', ended)
      if (!contents.isDestroyed()) {
        for (const event of events) navigation.removeListener(event, take)
        contents.removeListener('destroyed', ended)
        tab.close()
      }
      resolve(address)
    }
    function take (event: Navigating): void {
      if (!matches(event.url)) return
      event.preventDefault()
      if (event.isMainFrame !== false) finish(event.url)
    }
    function ended (): void { finish(undefined) }
    for (const event of events) navigation.on(event, take)
    contents.once('destroyed', ended)
    if (signal.aborted) ended()
    else signal.addEventListener('abort', ended, { once: true })
  })
}
