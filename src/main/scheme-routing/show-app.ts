// Brings an app's page in front for a link sent to it: the tab already showing the app, in whichever window holds it,
// else a new tab at the app's address in the window the link came from, in that tab's tunnel. Pure over the window registry's reading
// methods, so it is unit tested with fakes.
import type { ShellWindow } from '../shell/window-registry.js'
import { partitionForTab } from '../shell/tab-partition.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'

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

/** The first tab showing the app that may take a link from a tab carrying `choice`: any of them with no choice, else one in the session the choice calls for. */
function showingTab (windows: AppWindows, origin: string, choice: TabTunnelChoice | undefined): { window: ShellWindow, tabId: string } | null {
  const wanted = choice === undefined ? undefined : partitionForTab(`${origin}/`, choice)
  for (const contents of windows.liveTabsOn(origin)) {
    const holder = windows.findTab(contents as never)
    if (holder !== null && (choice === undefined || holder.window.tabs.record(holder.tabId)?.partition === wanted)) return holder
  }
  return null
}

export function showApp (windows: AppWindows, origin: string, from: object | undefined): void {
  const source = from === undefined ? null : windows.findTab(from as never)
  // The link was chosen by the page of `from`: it travels by that tab's tunnel.
  const choice = source?.window.tabs.record(source.tabId)?.tunnelChoice
  const holder = showingTab(windows, origin, choice)
  if (holder !== null) {
    holder.window.tabs.activateTab(holder.tabId)
    bringForward(holder.window)
    return
  }
  const target = source?.window ?? windows.focused()
  if (target === undefined) return
  if (choice === undefined) target.tabs.createTab(`${origin}/`, true)
  else target.tabs.createTab(`${origin}/`, true, undefined, choice)
  bringForward(target)
}
