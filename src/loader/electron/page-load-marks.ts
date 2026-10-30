// Tells `../serve/page-loads.ts` which pages the person's tabs are loading. Tied to Electron through the navigation
// events of a `WebContents`; what counts as a page load is `notePageLoadsOf`, which takes anything that emits them.
import { pageLoads } from '../serve/page-loads.js'
import type { PageLoads } from '../serve/page-loads.js'

interface NavigationDetails {
  readonly url: string
  readonly isMainFrame: boolean
  readonly isSameDocument?: boolean
}

interface Navigating {
  on (event: 'did-start-navigation' | 'did-redirect-navigation', listener: (details: NavigationDetails) => void): unknown
}

/**
 * Notes a main-frame load the tab starts, and the address a server redirect sends it to: those are the requests the
 * page's own code cannot make. A frame inside the page is not one (a page can start those itself), nor is a change of
 * address inside the same document.
 */
export function notePageLoadsOf (contents: Navigating, loads: PageLoads): void {
  contents.on('did-start-navigation', (details) => { if (details.isMainFrame && details.isSameDocument !== true) loads.note(details.url) })
  contents.on('did-redirect-navigation', (details) => { if (details.isMainFrame) loads.note(details.url) })
}

let watching = false

/** Notes the page loads of every tab, those open now and those to come. Called once, before the first app is served live. */
export async function watchPageLoads (): Promise<void> {
  if (watching) return
  watching = true
  const { app, webContents } = await import('electron')
  for (const contents of webContents.getAllWebContents()) notePageLoadsOf(contents, pageLoads)
  app.on('web-contents-created', (_event, contents) => { notePageLoadsOf(contents, pageLoads) })
}
