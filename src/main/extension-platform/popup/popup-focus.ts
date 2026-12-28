// What a popup does about the keyboard: what a loss of it means, and where it may be taken back. Taking it must never
// raise a window over the one the person is in.
import { BaseWindow, BrowserWindow } from 'electron'
import type { View, WebContents } from 'electron'

export type BlurVerdict = 'close' | 'reclaim' | 'stay' | 'wait'

/** Asked in this order, and no further than the first answer: a later question may not be safe, or may have an effect. */
export function judgeBlur (ask: {
  parentGone: () => boolean
  keptByHost: () => boolean
  devToolsOpen: () => boolean
  navigationAbsorbs: () => boolean
  appFocused: () => boolean
}): BlurVerdict {
  if (ask.parentGone()) return 'close'
  if (ask.keptByHost()) return 'reclaim'
  if (ask.devToolsOpen() || ask.navigationAbsorbs()) return 'stay'
  return ask.appFocused() ? 'close' : 'wait'
}

export type ReclaimVerdict = 'close' | 'focus' | 'wait'

export function judgeReclaim (ask: { parentGone: () => boolean, parentFocused: () => boolean, appFocused: () => boolean }): ReclaimVerdict {
  if (ask.parentGone()) return 'close'
  if (ask.parentFocused()) return 'focus'
  return ask.appFocused() ? 'close' : 'wait'
}

function appWindows (): BaseWindow[] {
  return [...new Set<BaseWindow>([...BaseWindow.getAllWindows(), ...BrowserWindow.getAllWindows()])].filter((window) => !window.isDestroyed())
}

export function appFocused (): boolean {
  return appWindows().some((window) => window.isFocused())
}

/** The pages of the views under `root`, `except` left out. */
export function pagesIn (root: View, except: WebContents): WebContents[] {
  const found: WebContents[] = []
  for (const child of root.children) {
    const contents = (child as { webContents?: WebContents }).webContents
    if (contents !== undefined && contents !== except && !contents.isDestroyed()) found.push(contents)
    found.push(...pagesIn(child, except))
  }
  return found
}

interface Focusable {
  on: (event: 'focus', listener: () => void) => unknown
  removeListener: (event: 'focus', listener: () => void) => unknown
  isDestroyed: () => boolean
}

/** Runs `then` once, at the next focus of an app window or of one of `pages`. Returns what stops the waiting. */
export function onNextAppFocus (pages: readonly WebContents[], then: () => void): () => void {
  const sources = [...appWindows(), ...pages] as unknown as Focusable[]
  const stop = (): void => {
    for (const source of sources) {
      if (!source.isDestroyed()) source.removeListener('focus', heard)
    }
  }
  const heard = (): void => { stop(); then() }
  for (const source of sources) source.on('focus', heard)
  return stop
}
