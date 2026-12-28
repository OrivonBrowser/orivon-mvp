// Gives the page in a tab the members of `window.chrome` that Chromium gives every page and Electron's build leaves out
// (../shared/chrome-object.ts), before the page's first script. Top frame only: the frames below get theirs from
// src/main/shell/frame-chrome-object.ts. A sign-in host is shown Firefox's identity, which has no such members.
import { contextBridge } from 'electron'
import { installChromeObject } from '../shared/chrome-object.js'
import { onSignInHost } from './sign-in-identity.js'

/** Fail-open like the other main-world installers: `executeInMainWorld` is `@experimental`, and a page without these members is degraded, not broken. */
export function installPageChromeObject (): void {
  if (onSignInHost()) return
  try {
    contextBridge.executeInMainWorld({ func: installChromeObject })
  } catch (error) {
    console.error('[orivon] chrome.loadTimes, chrome.csi and chrome.app not installed', error)
  }
}
