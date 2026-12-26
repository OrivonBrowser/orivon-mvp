// `chrome.offscreen`: one hidden document for an extension.
import type { OffscreenDocuments, PlatformCore } from '../types.js'

export function installOffscreen (core: PlatformCore): OffscreenDocuments {
  void core
  throw new Error('not built yet')
}
