// When the page a call came from goes. What a page opens mostly hangs on a port that dies with it. A web context is addressed by
// id, so without this it would run on, and send by the way of that page, for as long as another tab shows the website.

import type { ControlSender } from './relay/port-transport.js'

const ERR_ABORTED = -3

/**
 * Calls `replaced` each time the page's main frame commits another document (a reload too, never a hash change or a history push).
 * `did-navigate` is not sent for the runtime's own error page: a failed load that committed one reads its address back from the tab,
 * where a stopped load, or one that left the page in place, does not.
 */
export function onDocumentReplaced (page: ControlSender, replaced: () => void): void {
  page.on?.('did-navigate', replaced)
  page.on?.('did-fail-provisional-load', (_event, code, _description, url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED && page.getURL?.() === url) replaced()
  })
}

/** What waits for each page to go. */
const waiting = new WeakMap<ControlSender, Set<() => void>>()

/**
 * Runs `work` once, when `page` commits another document, closes or loses its process; at once when it is closed already.
 * Returns what stops the wait.
 */
export function whenPageGoes (page: ControlSender, work: () => void): () => void {
  if (page.isDestroyed()) {
    work()
    return () => {}
  }
  const works = waiting.get(page) ?? new Set<() => void>()
  if (!waiting.has(page)) {
    waiting.set(page, works)
    const gone = (): void => {
      const due = [...works]
      works.clear()
      for (const one of due) one()
    }
    onDocumentReplaced(page, gone)
    page.on?.('destroyed', gone)
    page.on?.('render-process-gone', gone)
  }
  works.add(work)
  return () => { works.delete(work) }
}
