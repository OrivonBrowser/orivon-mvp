// What a tab's page sees of `Notification` beyond what Electron gives it.
//
// A click on a notification brings its tab to the front when the page calls `window.focus()`, as in Chrome. Electron
// gives the page the click and its `focus()` reaches nobody, so the page's own world notes each click the browser made
// on a notification this page constructed, and a `focus()` within a second of one asks main (../main/sessions/
// notification-focus.ts). A script's own `dispatchEvent` is not trusted and counts for nothing.
//
// `Notification.permission` reads `default` for a site nobody has decided about, and `requestPermission()` answers it
// for a question closed without a choice. The engine says `denied` for both, so only then is main asked
// (../main/sessions/notification-state-ipc.ts): nothing is asked at document start, a granted page never asks, and
// each read is current after an answer or a change in the site popup or Settings. Only a `denied` can become `default`.
import { contextBridge, ipcRenderer } from 'electron'
import { NOTIFICATION_FOCUS_CHANNEL, NOTIFICATION_STATE_CHANNEL } from '../main/channels.js'
import { inMainFrame } from './frame.js'

/**
 * Runs in the page's main world through contextBridge.executeInMainWorld, so it closes over nothing from this module.
 * Every native it uses is taken now, before a page script has run.
 */
export function wrapNotificationFocus (send: () => void, askState: () => unknown): void {
  'strict in the page'
  if (typeof Notification === 'undefined') return
  const Native = Notification
  const nativeFocus = window.focus
  const { apply, construct, getOwnPropertyDescriptor } = Reflect
  const define = Object.defineProperty
  const then = Promise.prototype.then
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
  const readPermission = getOwnPropertyDescriptor(Native, 'permission')?.get
  const nativeRequest = getOwnPropertyDescriptor(Native, 'requestPermission')?.value as ((...args: unknown[]) => Promise<unknown>) | undefined
  const state = (engine: unknown): unknown => {
    try {
      return engine === 'denied' && askState() === 'default' ? 'default' : engine
    } catch {
      return engine
    }
  }
  if (readPermission !== undefined) {
    // Each stand-in is a Proxy, which keeps the browser's own name, length and native source text.
    const get = new Proxy(readPermission, { apply: (target) => state(apply(target, Native, [])) })
    define(Native, 'permission', { configurable: true, enumerable: true, get })
  }
  if (nativeRequest !== undefined) {
    const requestPermission = new Proxy(nativeRequest, {
      apply: (target, _self, [done]: unknown[]): Promise<unknown> => {
        const answered = apply(then, apply(target, Native, []) as Promise<unknown>, [state]) as Promise<unknown>
        if (typeof done === 'function') void apply(then, answered, [done as (value: unknown) => void])
        return answered
      }
    })
    define(Native, 'requestPermission', { configurable: true, enumerable: true, writable: true, value: requestPermission })
  }

  // What a page made still says it was made by the constructor the page sees.
  Native.prototype.constructor = wrapped
  const platform = getOwnPropertyDescriptor(window, 'Notification')
  Object.defineProperty(window, 'Notification', { value: wrapped, writable: true, configurable: true, enumerable: platform?.enumerable ?? false })

  const focus = new Proxy(nativeFocus, {
    apply: (target): void => {
      if (clickedAt !== undefined && now() - clickedAt <= 1000) {
        clickedAt = undefined
        send()
      }
      apply(target, window, [])
    }
  })
  Object.defineProperty(window, 'focus', { value: focus, writable: true, enumerable: true, configurable: true })
}

/** For a tab's top frame only. */
export function installNotificationFocus (): void {
  if (!inMainFrame()) return
  try {
    contextBridge.executeInMainWorld({
      func: wrapNotificationFocus,
      args: [() => { ipcRenderer.send(NOTIFICATION_FOCUS_CHANNEL) }, (): unknown => ipcRenderer.sendSync(NOTIFICATION_STATE_CHANNEL)]
    })
  } catch (error) {
    console.error('[orivon] notifications not wrapped', error)
  }
}
