// Stands for `popup/popup.ts`. Kept apart from the fixtures: a mock that imported them would wait on itself.
import type { ExtensionPopup, PopupRequest } from '../../types.js'

export interface FakePopup extends ExtensionPopup { readonly request: PopupRequest }

/** Every popup made since the last rig, newest last. */
export const popups: FakePopup[] = []

/** Stands for `popup/popup.ts`. */
export function fakeCreatePopup (request: PopupRequest, created: (popup: ExtensionPopup) => void): ExtensionPopup {
  let destroyed = false
  const closed: Array<() => void> = []
  const popup: FakePopup = {
    request,
    extensionId: request.extensionId,
    webContents: { isDestroyed: () => destroyed } as never,
    get parent () { return destroyed ? undefined : request.parent },
    isDestroyed: () => destroyed,
    destroy: () => {
      if (destroyed) return
      destroyed = true
      for (const listener of closed) listener()
    },
    onClosed: (listener) => { closed.push(listener) }
  }
  popups.push(popup)
  try {
    created(popup)
  } catch (error) {
    popup.destroy()
    throw error
  }
  return popup
}
