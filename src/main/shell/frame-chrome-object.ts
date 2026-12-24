// Gives the frames inside a tab's page the members of `window.chrome` that Chromium gives every document and Electron's
// build leaves out (../../shared/chrome-object.ts): a video player another site embeds reads them as the top page does.
// No preload runs in a frame below the top one, so the browser process hands each such frame the script as its document
// commits. The script is constant, goes into the frame's own world and carries nothing of the browser's. It is a message to
// the renderer, so a frame's first inline script can run ahead of it. Tied to Electron.
import { webFrameMain } from 'electron'
import type { WebContents } from 'electron'
import { installChromeObject } from '../../shared/chrome-object.js'
import { isSignInHost } from './sign-in-identity.js'
import { resolveSignInHosts } from './sign-in-identity-test-seam.js'

const SCRIPT = `(${installChromeObject.toString()})()`

/** Whether a frame at `url` gets them: a website's document does, an extension's page has a `chrome` of its own, and a sign-in host is shown Firefox's identity (./sign-in-identity.ts). */
function getsChromeObject (url: string, signInHosts: readonly string[]): boolean {
  if (!/^(?:https?|about|blob|data):/.test(url)) return false
  try {
    return !isSignInHost(new URL(url).host, signInHosts)
  } catch {
    return false
  }
}

/** Watches the frames of a tab's page. The top frame is the preload's (src/preload/chrome-object.ts). */
export function giveFramesChromeObject (contents: Pick<WebContents, 'on'>): void {
  const signInHosts = resolveSignInHosts()
  contents.on('did-frame-navigate', (_event, url, _code, _status, isMainFrame, processId, routingId) => {
    if (isMainFrame || !getsChromeObject(url, signInHosts)) return
    // The frame can be gone by now, or be one that runs no script (`sandbox` without `allow-scripts`): neither needs it.
    webFrameMain.fromId(processId, routingId)?.executeJavaScript(SCRIPT).catch(() => {})
  })
}
