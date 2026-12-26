// The page that opens under an extension's button.
import type { ExtensionPopup, PopupRequest } from '../types.js'

/** Makes the popup and starts its page. `created` runs in between: the page exists and has loaded nothing. */
export function createPopup (request: PopupRequest, created: (popup: ExtensionPopup) => void): ExtensionPopup {
  void request; void created
  throw new Error('not built yet')
}
