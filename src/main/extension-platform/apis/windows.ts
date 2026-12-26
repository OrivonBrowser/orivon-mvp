// `chrome.windows`: the windows that hold the session's tabs.
import type { CallerWindow, PlatformCore, TabDetailsSource } from '../types.js'

export function installWindows (core: PlatformCore, details: TabDetailsSource, callerWindow: CallerWindow): void {
  void core; void details; void callerWindow
  throw new Error('not built yet')
}
