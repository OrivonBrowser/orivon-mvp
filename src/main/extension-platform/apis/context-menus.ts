// `chrome.contextMenus`: the items extensions add to menus.
import type { ContextMenus, PlatformCore, TabDetailsSource } from '../types.js'

export function installContextMenus (core: PlatformCore, details: TabDetailsSource): ContextMenus {
  void core; void details
  throw new Error('not built yet')
}
