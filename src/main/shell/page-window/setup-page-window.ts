// What a page window does that an ordinary one does not: its title names the page and the site, and the page may move
// and resize this window, within the screen.
import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import type { TabManager } from '../tabs.js'
import { clampToArea, MIN_PAGE_WINDOW_HEIGHT, MIN_PAGE_WINDOW_WIDTH } from './features.js'
import { pageWindowMinWidth } from './min-width.js'
import { PAGE_BAR_HEIGHT } from './open-page-window.js'

function hostOf (url: string): string {
  try { return new URL(url).host } catch { return '' }
}

export function setUpPageWindow (win: BaseWindow, tabs: TabManager): void {
  const watched = new WeakSet<WebContents>()
  let minWidth = MIN_PAGE_WINDOW_WIDTH
  const moveTo = (event: { preventDefault: () => void }, wanted: Rectangle): void => {
    event.preventDefault()
    if (win.isDestroyed() || win.isFullScreen() || win.isMaximized()) return
    const area = screen.getDisplayMatching(win.getBounds()).bounds
    win.setBounds(clampToArea({ ...wanted, height: wanted.height + PAGE_BAR_HEIGHT }, area, minWidth))
  }
  /** The window is never narrower than what the site's name needs, up to the width of its screen. */
  const fitName = (url: string): void => {
    const area = screen.getDisplayMatching(win.getBounds()).bounds
    const needed = Math.min(pageWindowMinWidth(url, process.platform), area.width)
    if (needed === minWidth) return
    minWidth = needed
    win.setMinimumSize(needed, MIN_PAGE_WINDOW_HEIGHT)
    const bounds = win.getBounds()
    if (bounds.width < needed && !win.isMaximized() && !win.isFullScreen()) win.setBounds(clampToArea(bounds, area, needed))
  }
  const update = (): void => {
    if (win.isDestroyed()) return
    const contents = tabs.activeWebContents()
    if (contents === undefined || contents.isDestroyed()) return
    if (!watched.has(contents)) {
      watched.add(contents)
      contents.on('content-bounds-updated', moveTo)
    }
    const url = tabs.getState().tabs.find((tab) => tab.id === tabs.getState().activeTabId)?.displayUrl ?? contents.getURL()
    fitName(url)
    const host = hostOf(contents.getURL())
    const title = contents.getTitle()
    // Ends with the site whatever the page titles itself, so the title cannot pass for another program's.
    win.setTitle([title, host].filter((part) => part !== '').join(' - ') || 'Orivon')
  }
  tabs.onStateChange(update)
  update()
}
