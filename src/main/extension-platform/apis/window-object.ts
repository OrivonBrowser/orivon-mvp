// A window as `chrome.windows` describes it, read from the live window at each call and event.
import type { BaseWindow, Extension } from 'electron'
import type { PlatformCore, TabDetails, TabDetailsSource } from '../types.js'

export interface WindowDetails {
  id: number
  focused: boolean
  left: number
  top: number
  width: number
  height: number
  state: 'normal' | 'minimized' | 'maximized' | 'fullscreen'
  alwaysOnTop: boolean
  type: 'normal' | 'popup'
  incognito: boolean
  sessionId: string
  tabs?: TabDetails[]
}

export function windowTypeOf (core: PlatformCore, window: BaseWindow): 'normal' | 'popup' {
  return core.host.windowType?.(window) ?? 'normal'
}

/** The window without its tabs. The caller has checked that it is not destroyed. */
export function describeWindow (core: PlatformCore, window: BaseWindow): WindowDetails {
  const [left = 0, top = 0] = window.getPosition()
  const [width = 0, height = 0] = window.getSize()
  return {
    id: window.id,
    focused: window.isFocused(),
    left,
    top,
    width,
    height,
    state: window.isMaximized() ? 'maximized' : window.isMinimized() ? 'minimized' : window.isFullScreen() ? 'fullscreen' : 'normal',
    alwaysOnTop: window.isAlwaysOnTop(),
    type: windowTypeOf(core, window),
    incognito: !core.session.isPersistent(),
    sessionId: 'default'
  }
}

/** The window's tabs in the order they were added: whole for an event, as `extension` may see them for an answer. */
export function windowTabs (core: PlatformCore, details: TabDetailsSource, window: BaseWindow, extension?: Extension): TabDetails[] {
  const tabs: TabDetails[] = []
  for (const tab of core.record.tabs()) {
    if (tab.isDestroyed() || core.record.windowOf(tab) !== window) continue
    const known = details.cached(tab)
    if (known !== undefined) tabs.push(extension === undefined ? known : details.seenBy(extension, known))
  }
  return tabs
}
