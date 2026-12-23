// Installs the quit gate with the first window and hears each window's end of session (Windows).
// Listed after the session recorder in ../window-hooks.ts: the gate's `before-quit` listener has
// to be prepended after the recorder's, so that it runs before it.
import { app, powerMonitor } from 'electron'
import type { WindowHook } from '../window-hooks.js'
import { installQuitGate, noteSystemEnding } from './quit-gate.js'

let installed = false

export const unsavedPagesHook: WindowHook = {
  name: 'unsaved-pages',
  opened: ({ window, services }) => {
    window.window.on('query-session-end', noteSystemEnding)
    window.window.on('session-end', noteSystemEnding)
    if (installed) return
    installed = true
    installQuitGate({ app, windows: () => services.windows.all(), powerMonitor, signals: process })
  }
}
