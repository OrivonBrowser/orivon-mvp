// The elements the toolbar draws extension buttons with. Loaded by the shell's own preload, for its toolbar page alone.
//
// The page gets closures for the four toolbar calls and for "the buttons changed", never `ipcRenderer`; they go to
// `installToolbarElements` as its argument, so nothing is left on the page's `window`.

import { contextBridge, ipcRenderer } from 'electron'
import { ICON_HOST, OWN_SESSION, TOOLBAR_CALLS, TOOLBAR_CALL_CHANNEL, TOOLBAR_CHANGED_CHANNEL } from '../../main/extension-platform/messages.js'
import type { ToolbarPress } from '../../main/extension-platform/messages.js'
import { installToolbarElements } from './elements.js'
import type { ToolbarBridge, ToolbarConfig } from './elements.js'
import { TOOLBAR_STYLE } from './style.js'

function toolbarCall (session: string, call: string, ...args: unknown[]): Promise<unknown> {
  return ipcRenderer.invoke(TOOLBAR_CALL_CHANNEL, session, call, ...args)
}

const bridge: ToolbarBridge = {
  state: (session) => toolbarCall(session, TOOLBAR_CALLS.state),
  press: (session, press: ToolbarPress) => toolbarCall(session, TOOLBAR_CALLS.press, press),
  watch: (session) => toolbarCall(session, TOOLBAR_CALLS.watch),
  unwatch: (session) => toolbarCall(session, TOOLBAR_CALLS.unwatch),
  // The IPC event stays on this side: the page is only told that something changed.
  onChanged: (listener) => { ipcRenderer.on(TOOLBAR_CHANGED_CHANNEL, () => { listener() }) }
}

const config: ToolbarConfig = { ownSession: OWN_SESSION, iconHost: ICON_HOST, style: TOOLBAR_STYLE }

/** Defines `<browser-action-list>` in the page. Call once, and only for the toolbar's own page. */
export function defineToolbarActions (): void {
  // `executeInMainWorld` is `@experimental`: without it the toolbar has no extension buttons, and the rest of it works.
  try {
    if (process.contextIsolated) contextBridge.executeInMainWorld({ func: installToolbarElements, args: [bridge, config] })
    else installToolbarElements(bridge, config)
  } catch (error) {
    console.error('[toolbar actions] the extension buttons could not be defined', error)
  }
}
