// Empties an extension's chrome.storage from inside its own origin. The stores behind it stay open in
// Chromium for as long as the process runs, so deleting their files while the extension loaded would
// leave a later install in the same run reading the old values and writing into unlinked files; only
// the extension's own API can empty them in place. Needs the extension loaded.
import { BrowserWindow } from 'electron'
import type { Session } from 'electron'
import { withTimeout } from '../page-tools/with-timeout.js'

const CLEAR_SCRIPT = "Promise.all(['local', 'sync'].map((area) => chrome.storage[area].clear()))"
/** The extension's own code can answer for the page and for the call, so neither is waited on for ever: removing it must end. */
export const CLEAR_LIMIT_MS = 5000

/** Rejects when the extension has no chrome.storage (it holds no `storage` permission, so it keeps nothing there), or does not finish in time. */
export async function clearChromeStorage (session: Session, id: string): Promise<void> {
  const window = new BrowserWindow({ show: false, webPreferences: { session, sandbox: true } })
  try {
    await withTimeout((async () => {
      await window.loadURL(`chrome-extension://${id}/manifest.json`)
      await window.webContents.executeJavaScript(CLEAR_SCRIPT, true)
    })(), CLEAR_LIMIT_MS, 'emptying the extension\'s storage')
  } finally {
    window.destroy()
  }
}
