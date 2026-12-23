// A click on a notification brings its tab to the front when the page calls `window.focus()`, as in Chrome. Electron
// gives the page the click and its `focus()` reaches nobody, so the page's own world notes each click the browser made
// on a notification this page constructed, and a `focus()` within a second of one asks main (../main/sessions/
// notification-focus.ts). A script's own `dispatchEvent` is not trusted and counts for nothing.
import { contextBridge, ipcRenderer } from 'electron'
import { NOTIFICATION_FOCUS_CHANNEL } from '../main/channels.js'
import { inMainFrame } from './frame.js'

/**
 * Runs in the page's main world through contextBridge.executeInMainWorld, so it closes over nothing from this module.
 * Every native it uses is taken now, before a page script has run.
 */
export function wrapNotificationFocus (send: () => void): void {
  if (typeof Notification === 'undefined') return
  const Native = Notification
  const nativeFocus = window.focus
  const { apply, construct, getOwnPropertyDescriptor } = Reflect
  const listen = EventTarget.prototype.addEventListener
  const now = performance.now.bind(performance)
  let clickedAt: number | undefined

  const noteClick = (event: Event): void => {
    // `isTrusted` is the event's own, which a page cannot redefine; true only for a click the browser made.
    const trusted = getOwnPropertyDescriptor(event, 'isTrusted')?.get
    if (trusted !== undefined && apply(trusted, event, []) === true) clickedAt = now()
  }
  const wrapped = new Proxy(Native, {
    construct (target, args, newTarget) {
      const made = construct(target, args, newTarget) as Notification
      // Added first, so it has run before any handler of the page's.
      apply(listen, made, ['click', noteClick])
      return made
    }
  })
  // What a page made still says it was made by the constructor the page sees.
  Native.prototype.constructor = wrapped
  const platform = getOwnPropertyDescriptor(window, 'Notification')
  Object.defineProperty(window, 'Notification', { value: wrapped, writable: true, configurable: true, enumerable: platform?.enumerable ?? false })

  const focus = {
    focus (): void {
      if (clickedAt !== undefined && now() - clickedAt <= 1000) {
        clickedAt = undefined
        send()
      }
      apply(nativeFocus, window, [])
    }
  }.focus
  Object.defineProperty(window, 'focus', { value: focus, writable: true, enumerable: true, configurable: true })
}

/** For a tab's top frame only. */
export function installNotificationFocus (): void {
  if (!inMainFrame()) return
  try {
    contextBridge.executeInMainWorld({ func: wrapNotificationFocus, args: [() => { ipcRenderer.send(NOTIFICATION_FOCUS_CHANNEL) }] })
  } catch (error) {
    console.error('[orivon] a notification click cannot bring this tab forward', error)
  }
}
