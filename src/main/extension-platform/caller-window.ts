// The window an extension's page belongs to.
import { BrowserWindow } from 'electron'
import type { BaseWindow, WebContents } from 'electron'
import type { CallerWindow, PlatformCore } from './types.js'

export function createCallerWindow (core: PlatformCore, popupParentOf: (contents: WebContents) => BaseWindow | undefined): CallerWindow {
  return (call) => {
    if (call.type !== 'frame') return undefined
    const sender = call.sender as WebContents
    if (sender.isDestroyed()) return undefined
    const answers = [
      () => core.record.windowOf(sender),
      () => popupParentOf(sender),
      () => BrowserWindow.fromWebContents(sender)?.getParentWindow(),
      () => core.host.windowOf?.(sender)
    ]
    for (const answer of answers) {
      const window = answer()
      if (window != null && !window.isDestroyed()) return window
    }
    return undefined
  }
}
