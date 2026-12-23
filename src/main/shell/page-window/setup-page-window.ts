// What a page window does that an ordinary one does not: its title names the page and the site, and the page may move
// and resize this window, within the screen.
import { screen, type BaseWindow, type Rectangle, type WebContents } from 'electron'
import type { TabManager } from '../tabs.js'
import { clampToArea } from './features.js'
import { PAGE_BAR_HEIGHT } from './open-page-window.js'

function hostOf (url: string): string {
  try { return new URL(url).host } catch { return '' }
}

export function setUpPageWindow (win: BaseWindow, tabs: TabManager): void {
  const watched = new WeakSet<WebContents>()
  const moveTo = (event: { preventDefault: () => void }, wanted: Rectangle): void => {
    event.preventDefault()
    if (win.isDestroyed() || win.isFullScreen() || win.isMaximized()) return
    const area = screen.getDisplayMatching(win.getBounds()).bounds
    win.setBounds(clampToArea({ ...wanted, height: wanted.height + PAGE_BAR_HEIGHT }, area))
  }
  const update = (): void => {
    if (win.isDestroyed()) return
    const contents = tabs.activeWebContents()
    if (contents === undefined || contents.isDestroyed()) return
    if (!watched.has(contents)) {
      watched.add(contents)
      contents.on('content-bounds-updated', moveTo)
    }
    const host = hostOf(contents.getURL())
    const title = contents.getTitle()
    // Ends with the site whatever the page titles itself, so the title cannot pass for another program's.
    win.setTitle([title, host].filter((part) => part !== '').join(' - ') || 'Orivon')
  }
  tabs.onStateChange(update)
  update()
}
