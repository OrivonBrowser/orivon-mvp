// The window an extension's page belongs to.
import type { BaseWindow, WebContents } from 'electron'
import type { CallerWindow, PlatformCore } from './types.js'

export function createCallerWindow (core: PlatformCore, popupParentOf: (contents: WebContents) => BaseWindow | undefined): CallerWindow {
  void core; void popupParentOf
  throw new Error('not built yet')
}
