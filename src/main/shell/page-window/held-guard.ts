// What a page held for a window does not get until the person allows it: sound, a window, a dialog, a move of the
// window, or an address that would not be a popup of its opener's session. Questions and downloads are refused by the
// code that handles them, which looks at ./held-pages.ts. `release` gives the page back as it was made.
import type { IpcMainEvent, WebContents } from 'electron'
import { PAGE_DIALOG_CHANNEL, PAGE_PRINT_CHANNEL } from '../../channels.js'
import { isShellSchemeUrl } from '../shell-session.js'
import { holdPage, releasePage } from './held-pages.js'

export interface HeldGuard { readonly release: () => void }

type Listener = (...args: any[]) => void

/** Electron's own page dialog event, not in its typings (../page-dialogs.ts). */
const RUN_DIALOG = '-run-dialog'

export function guardHeldPage (guest: WebContents, fits: (url: string) => boolean): HeldGuard {
  holdPage(guest)
  guest.setAudioMuted(true)
  guest.setWindowOpenHandler(() => ({ action: 'deny' }))

  const emitter = guest as unknown as { listeners: (event: string) => Listener[], removeListener: (event: string, listener: Listener) => void, on: (event: string, listener: Listener) => void }
  const dialogs = emitter.listeners(RUN_DIALOG)
  for (const listener of dialogs) emitter.removeListener(RUN_DIALOG, listener)
  const dismiss: Listener = (_info: unknown, callback: (success: boolean, input: string) => void) => { callback(false, '') }
  const prompt = (event: IpcMainEvent): void => { event.returnValue = null }
  const leave = (event: { preventDefault: () => void }): void => { event.preventDefault() }
  const stay = (event: { readonly url: string, preventDefault: () => void, readonly isMainFrame?: boolean }): void => {
    if (event.isMainFrame !== false && (isShellSchemeUrl(event.url) || !fits(event.url))) event.preventDefault()
  }
  const noPrint = (event: IpcMainEvent): void => { event.returnValue = false }
  emitter.on(RUN_DIALOG, dismiss)
  guest.ipc.on(PAGE_PRINT_CHANNEL, noPrint)
  guest.ipc.on(PAGE_DIALOG_CHANNEL, prompt)
  guest.on('will-prevent-unload', leave)
  guest.on('content-bounds-updated', leave)
  guest.on('will-navigate', stay)
  guest.on('will-redirect', stay)

  return {
    release: () => {
      releasePage(guest)
      if (guest.isDestroyed()) return
      guest.ipc.removeListener(PAGE_PRINT_CHANNEL, noPrint)
      guest.setAudioMuted(false)
      emitter.removeListener(RUN_DIALOG, dismiss)
      for (const listener of dialogs) emitter.on(RUN_DIALOG, listener)
      guest.ipc.removeListener(PAGE_DIALOG_CHANNEL, prompt)
      guest.removeListener('will-prevent-unload', leave)
      guest.removeListener('content-bounds-updated', leave)
      guest.removeListener('will-navigate', stay)
      guest.removeListener('will-redirect', stay)
    }
  }
}
