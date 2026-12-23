// The windows the shell makes for an app's second page: how one is asked for, and which windows are one. window.ts
// binds the maker, so this folder never imports the window it makes.
import { screen, type BaseWindow } from 'electron'
import type { ShellServices } from '../shell-services.js'
import type { ShellWindowOptions } from '../window-options.js'
import type { TabManager } from '../tabs.js'
import type { TabTunnelChoice } from '../../route/tab-tunnel.js'
import { pageWindowBounds } from './features.js'
import type { PageWindowContent } from './gate.js'

/** The height of the one bar above a page window's page: the address, with the native window buttons beside it. */
export const PAGE_BAR_HEIGHT = 40

const makers = new WeakMap<ShellServices, (options: ShellWindowOptions) => BaseWindow>()
const pageWindows = new WeakSet<BaseWindow>()

export function bindPageWindows (services: ShellServices, make: (options: ShellWindowOptions) => BaseWindow): void {
  makers.set(services, make)
}

export function markPageWindow (win: BaseWindow): void { pageWindows.add(win) }
export function isPageWindow (win: BaseWindow): boolean { return pageWindows.has(win) }

/** The tabs of the ordinary window the person is using, or of a new, empty one: where a page window sends what it opens. */
export function ordinaryTabs (services: ShellServices): TabManager {
  const usable = services.windows.all().filter((entry) => !entry.window.isDestroyed() && !pageWindows.has(entry.window) && !entry.tabs.isDisposed())
  const found = usable.find((entry) => entry.window.isFocused()) ?? usable.at(-1)
  if (found !== undefined) {
    found.window.focus()
    return found.tabs
  }
  const make = makers.get(services)
  const made = make?.({ first: () => {} })
  const entry = services.windows.all().find((candidate) => candidate.window === made)
  if (entry === undefined) throw new Error('ordinaryTabs: no window could be made')
  return entry.tabs
}

/** A new page window holding `content`, placed as `features` asked, on the display of the window `near`. */
export function openPageWindow (services: ShellServices, near: BaseWindow | undefined, content: PageWindowContent, features: string, tunnelChoice: TabTunnelChoice | undefined): void {
  const make = makers.get(services)
  if (make === undefined) throw new Error('openPageWindow: no shell window was ever made')
  const display = near === undefined || near.isDestroyed() ? screen.getPrimaryDisplay() : screen.getDisplayMatching(near.getBounds())
  make({
    pageWindow: true,
    place: pageWindowBounds(features, display.bounds, PAGE_BAR_HEIGHT),
    first: (tabs) => {
      if ('view' in content) tabs.adoptPopup(content.view, content.partition, true, tunnelChoice)
      else tabs.createTab(content.url, true, content.loadOptions, tunnelChoice)
    }
  })
}
