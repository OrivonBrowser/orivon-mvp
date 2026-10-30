// A new tab in front for an address the browser itself chose, in the window that holds the tab it is for: the one a
// question was asked in, else the window in use. Pure over the window registry's reading methods, so it is unit
// tested with fakes. A page's own request never comes here (`popups.ts`). The tab keeps the tunnel choice of the tab
// the address is for, as an address the site-info panel opens does.
import type { ShellWindow } from './window-registry.js'

export interface BesideWindows {
  findTab: (contents: never) => { window: ShellWindow, tabId: string } | null
  focused: () => ShellWindow | undefined
}

/** Opens `url` in a new tab in front; does nothing when no window is open. `from` is the tab's contents the address is for. */
export function openBeside (windows: BesideWindows, url: string, from: unknown): void {
  const holder = from === undefined || from === null ? undefined : windows.findTab(from as never) ?? undefined
  const target = holder?.window ?? windows.focused()
  const choice = holder?.window.tabs.record(holder.tabId)?.tunnelChoice
  if (choice === undefined) target?.tabs.createTab(url, true)
  else target?.tabs.createTab(url, true, undefined, choice)
}
