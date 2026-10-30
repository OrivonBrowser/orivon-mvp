// Tells `../serve/page-loads.ts` which pages the person's tabs are loading. Tied to Electron through the navigation
// events of a `WebContents`; what counts as a page load is `notePageLoadsOf`, which takes anything that emits them.
import { pageLoads } from '../serve/page-loads.js'
import type { PageLoads } from '../serve/page-loads.js'

interface NavigationDetails {
  readonly url: string
  readonly isMainFrame: boolean
  readonly isSameDocument?: boolean
  readonly initiator?: { readonly url: string } | null
}

interface Navigating {
  on (event: 'did-start-navigation' | 'did-redirect-navigation', listener: (details: NavigationDetails) => void): unknown
}

function originOf (url: string): string | null {
  try { return new URL(url).origin } catch { return null }
}

/** True when a frame of the target's own origin started the navigation: the page's own script can do that, and Electron reports the start even when the navigation is then stopped and sends no request. */
function startedByItself (details: NavigationDetails): boolean {
  try {
    if (details.initiator == null) return false
    const from = originOf(details.initiator.url)
    return from !== null && from !== 'null' && from === originOf(details.url)
  } catch { return false }
}

/**
 * Notes a main-frame load the tab starts, and the address a server redirect sends it to. A load the page's own code
 * started (its own origin is the initiator) is not one: the event fires for a navigation that is then stopped and sends
 * no request, so noting it would let the page earn the mark for a request of its own. A typed address, a reload, Back and
 * a link from another origin start no such load. A frame inside the page is not one either, nor is a change of address
 * inside the same document.
 */
export function notePageLoadsOf (contents: Navigating, loads: PageLoads): void {
  contents.on('did-start-navigation', (details) => { if (details.isMainFrame && details.isSameDocument !== true && !startedByItself(details)) loads.note(details.url) })
  contents.on('did-redirect-navigation', (details) => { if (details.isMainFrame && !startedByItself(details)) loads.note(details.url) })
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
