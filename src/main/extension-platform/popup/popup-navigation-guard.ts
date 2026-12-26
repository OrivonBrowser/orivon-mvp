// A popup opened while the page under it is still navigating loses the keyboard when that page commits. That loss is
// not the person leaving, unless they clicked somewhere first.
import type { WebContents } from 'electron'

export interface NavigationGuard {
  /** True when a loss of focus belongs to the navigation and must not close the popup. */
  readonly absorb: () => boolean
  readonly dispose: () => void
}

export function guardNavigation (page: WebContents, pages: readonly WebContents[], then: {
  /** The navigation ended after a loss of focus was absorbed: the popup takes the keyboard back. */
  settled: () => void
  /** A click came after a loss of focus was absorbed: the person left. */
  clickedAway: () => void
}): NavigationGuard {
  let active = true
  let absorbed = false
  const clickable = [...new Set([page, ...pages])]

  const dispose = (): void => {
    if (!active) return
    active = false
    if (!page.isDestroyed()) {
      page.removeListener('did-navigate', settle)
      page.removeListener('did-stop-loading', settle)
      page.removeListener('did-fail-load', failed)
      page.removeListener('destroyed', settle)
    }
    for (const contents of clickable) {
      if (!contents.isDestroyed()) contents.removeListener('input-event', input)
    }
  }
  function settle (): void {
    if (!active) return
    dispose()
    if (absorbed) then.settled()
  }
  function failed (_event: unknown, _code: number, _description: string, _url: string, isMainFrame: boolean): void {
    if (isMainFrame) settle()
  }
  function input (_event: unknown, event: { type: string }): void {
    if (!active || event.type !== 'mouseDown') return
    dispose()
    if (absorbed) then.clickedAway()
  }

  page.on('did-navigate', settle)
  page.on('did-stop-loading', settle)
  page.on('did-fail-load', failed)
  page.on('destroyed', settle)
  for (const contents of clickable) contents.on('input-event', input)

  return {
    absorb: () => {
      if (active) absorbed = true
      return active
    },
    dispose
  }
}
