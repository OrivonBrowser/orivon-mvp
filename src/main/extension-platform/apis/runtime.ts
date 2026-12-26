// `chrome.runtime`: the pages an extension has open, and its options page.
import type { OffscreenDocuments, PlatformCore, ToolbarActions } from '../types.js'

export function installRuntime (core: PlatformCore, offscreen: OffscreenDocuments, actions: Pick<ToolbarActions, 'openPopup'>): void {
  void core; void offscreen; void actions
  throw new Error('not built yet')
}
