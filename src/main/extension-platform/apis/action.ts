// `chrome.action` and `chrome.browserAction`: the buttons of the toolbar, their values, clicks and popups.
import type { ContextMenus, ExtensionPopup, PlatformCore, TabDetailsSource, ToolbarActions } from '../types.js'

/** `popupCreated` is told of a popup as soon as its page exists, before it loads. */
export function installAction (core: PlatformCore, details: TabDetailsSource, menus: Pick<ContextMenus, 'actionItems'>, popupCreated: (popup: ExtensionPopup) => void): ToolbarActions {
  void core; void details; void menus; void popupCreated
  throw new Error('not built yet')
}
