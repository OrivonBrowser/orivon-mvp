// Brings an app's page in front for a link sent to it: the tab already showing the app, in whichever window holds it,
// else a new tab at the app's address in the window the link came from, in that tab's tunnel. Pure over the window registry's reading
// methods, so it is unit tested with fakes.
import type { ShellWindow } from '../shell/window-registry.js'
import { holdsRoute, keptRoute } from '../shell/held-route.js'
import { openFromTab } from '../shell/open-from-browser.js'
import { partitionForTab } from '../shell/tab-partition.js'
import type { TabRecord } from '../shell/tab-types.js'

export interface AppWindows {
  liveTabsOn: (origin: string) => object[]
  findTab: (contents: never) => { window: ShellWindow, tabId: string } | null
  focused: () => ShellWindow | undefined
}

/** Raises a window the way a link handed over by another program does (`shell/opener.ts`). */
function bringForward (entry: ShellWindow): void {
  if (entry.window.isMinimized()) entry.window.restore()
  entry.window.show()
  entry.window.focus()
}

/** The first tab showing the app that may take a link from `source`: any of them for a tab with no tunnel, else one in the session its link would open in. */
function showingTab (windows: AppWindows, origin: string, source: TabRecord | undefined): { window: ShellWindow, tabId: string } | null {
  const url = `${origin}/`
  const routed = source !== undefined && (source.tunnelChoice !== undefined || holdsRoute(source))
  const wanted = routed ? keptRoute(source, url)?.route.partition ?? partitionForTab(url, source.tunnelChoice) : undefined
  for (const contents of windows.liveTabsOn(origin)) {
    const holder = windows.findTab(contents as never)
    if (holder !== null && (!routed || holder.window.tabs.record(holder.tabId)?.partition === wanted)) return holder
  }
  return null
}

export function showApp (windows: AppWindows, origin: string, from: object | undefined): void {
  const asked = from === undefined ? null : windows.findTab(from as never)
  // The link was chosen by the page of `from`: it travels by that tab's tunnel.
  const source = asked?.window.tabs.record(asked.tabId)
  const holder = showingTab(windows, origin, source)
  if (holder !== null) {
    holder.window.tabs.activateTab(holder.tabId)
    bringForward(holder.window)
    return
  }
  const target = asked?.window ?? windows.focused()
  if (target === undefined) return
  openFromTab(target.tabs, source, `${origin}/`)
  bringForward(target)
}
