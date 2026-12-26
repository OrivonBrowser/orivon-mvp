// `chrome.tabs`: the tabs of the session, and what each extension may see of them.
import type { CallerWindow, PlatformCore, TabDetailsSource } from '../types.js'

export function installTabs (core: PlatformCore, callerWindow: CallerWindow): TabDetailsSource {
  void core; void callerWindow
  throw new Error('not built yet')
}
