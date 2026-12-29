// The cover over the tabs of a website whose renderers the shell ends so that the app replacing it is served to none of the website's code. An ended tab has no page until
// something loads it, and a tab in front shows nothing but a flat colour for that span, so it is covered with the same screens a first visit and an update use.
import type { WebContents } from 'electron'
import type { TabScreens } from './tab-screens.js'

/**
 * Covers each of `pages` that a window holds as a tab, now, and returns what to call once their renderers are gone: each cover then ends as its tab's new document
 * is ready, wherever the tab is loaded from (`TabScreens.endWhenReady`). A page that is no tab, or is destroyed, has no screens and is left as it is.
 */
export function coverEndedTabs (pages: readonly WebContents[], screensFor: (contents: WebContents, address: string) => TabScreens | undefined): () => void {
  const covered: TabScreens[] = []
  for (const page of pages) {
    if (page.isDestroyed()) continue
    const screens = screensFor(page, page.getURL())
    if (screens === undefined) continue
    screens.cover({ kind: 'opening', name: '' })
    covered.push(screens)
  }
  return () => { for (const screens of covered) screens.endWhenReady() }
}
