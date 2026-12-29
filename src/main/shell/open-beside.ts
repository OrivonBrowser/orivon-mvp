// A new tab in front for an address the browser itself chose, in the window that holds the tab it is for: the one a
// question was asked in, else the window in use. Pure over the window registry's reading methods, so it is unit
// tested with fakes. A page's own request never comes here (`popups.ts`). The tab keeps the tunnel choice of the tab
// the address is for, and the routed session that holds it (`held-route.ts`), as an address the site-info panel opens does.
import type { WebContents } from 'electron'
import { parseInternalUrl } from '../pages/internal-pages.js'
import { openFromTab } from './open-from-browser.js'
import type { ShellWindow } from './window-registry.js'

export interface BesideWindows {
  findTab: (contents: never) => { window: ShellWindow, tabId: string } | null
  focused: () => ShellWindow | undefined
}

/** Opens `url` in a new tab in front; does nothing when no window is open. `from` is the tab's contents the address is for. Gives the new tab's contents, which are alive in the turn it was made in. */
export function openBeside (windows: BesideWindows, url: string, from: unknown): WebContents | undefined {
  const holder = from === undefined || from === null ? undefined : windows.findTab(from as never) ?? undefined
  const target = holder?.window ?? windows.focused()
  // One of the shell's own pages is opened as such: `createTab` refuses an `orivon:` address, and the tab it makes stays blank.
  const internal = parseInternalUrl(url)
  if (internal !== null) {
    target?.tabs.openInternal(internal.page, internal.path)
    return undefined
  }
  const source = holder?.window.tabs.record(holder.tabId)
  const id = source === undefined ? target?.tabs.createTab(url, true) : target === undefined ? undefined : openFromTab(target.tabs, source, url)
  return id === undefined ? undefined : target?.tabs.liveWebContents(id)
}
