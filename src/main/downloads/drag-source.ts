// The page a drag out of the browser starts from.
import type { WebContents } from 'electron'
import type { ShellWindow } from '../shell/window-registry.js'

export type DragSource = Pick<WebContents, 'startDrag'>

/**
 * Where a drag out of a panel over the page starts from: the page in front. macOS draws the picture as far from the pointer
 * as the view given is from the window's bottom left corner, and only the page in front sits in that corner.
 */
export function dragSourceOf (window: Pick<ShellWindow, 'tabs' | 'chrome'>): DragSource {
  return window.tabs.activeWebContents() ?? window.chrome.webContents
}
