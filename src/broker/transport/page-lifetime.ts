// When the page a call came from goes. What a page opens mostly hangs on a port that dies with it. A web context is addressed by
// id, so without this it would run on, and send by the way of that page, for as long as another tab shows the website.

import type { ControlSender } from './relay/port-transport.js'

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
    page.on?.('did-navigate', gone)
    page.on?.('destroyed', gone)
    page.on?.('render-process-gone', gone)
  }
  works.add(work)
  return () => { works.delete(work) }
}
