// The page a drag out of the browser starts from.
import type { WebContents } from 'electron'
import type { ShellWindow } from '../shell/window-registry.js'

export type DragSource = Pick<WebContents, 'startDrag'>

/**
 * Where a drag out of a panel over the page starts from: the page in front. macOS puts the picture under the pointer only
 * for a view that reaches the window's bottom left corner, as the page does, and beside it for a panel or the chrome.
 */
export function dragSourceOf (window: Pick<ShellWindow, 'tabs' | 'chrome'>): DragSource {
  return window.tabs.activeWebContents() ?? window.chrome.webContents
}
