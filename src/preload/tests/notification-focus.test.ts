import { afterEach, describe, expect, it, vi } from 'vitest'
import { wrapNotificationFocus } from '../notification-focus.js'

afterEach(() => { vi.unstubAllGlobals() })

/** An event as the browser hands it: `isTrusted` an own accessor. */
function click (trusted: boolean): Event {
  const event = new Event('click')
  Object.defineProperty(event, 'isTrusted', { get: () => trusted, configurable: true })
  return event
}

function page () {
  class FakeNotification extends EventTarget {
    static readonly permission = 'granted'
    constructor (readonly title: string) { super() }
  }
  const nativeFocus = vi.fn()
  const window = { focus: nativeFocus, Notification: FakeNotification }
  vi.stubGlobal('window', window)
  vi.stubGlobal('Notification', FakeNotification)
  let now = 5_000
  vi.stubGlobal('performance', { now: () => now })
  const send = vi.fn()
  wrapNotificationFocus(send)
  return { window, send, nativeFocus, FakeNotification, pass: (ms: number) => { now += ms } }
}

describe('window.focus() after a click on a notification', () => {
  it('asks to come forward, once, for a click the browser made on a notification the page constructed', () => {
    const { window, send, nativeFocus } = page()
    const note = new window.Notification('hello')
    note.addEventListener('click', () => { window.focus(); window.focus() })
    note.dispatchEvent(click(true))
    expect(send).toHaveBeenCalledTimes(1)
    expect(nativeFocus).toHaveBeenCalledTimes(2)
  })

  it('counts for one second and no longer', () => {
    const { window, send, pass } = page()
    const note = new window.Notification('hello')
    note.dispatchEvent(click(true))
    pass(1001)
    window.focus()
    expect(send).not.toHaveBeenCalled()
  })

  it('is nothing with no click, and nothing for a click a script made', () => {
    const { window, send } = page()
    window.focus()
    const note = new window.Notification('hello')
    note.addEventListener('click', () => { window.focus() })
    note.dispatchEvent(click(false))
    expect(send).not.toHaveBeenCalled()
  })

  it('takes no word of a page that changed Function.prototype.call', () => {
    const { window, send } = page()
    const note = new window.Notification('hello')
    note.addEventListener('click', () => { window.focus() })
    const made = click(false)
    const native = Function.prototype.call
    // eslint-disable-next-line no-extend-native
    Function.prototype.call = function () { return true } as typeof native
    try { note.dispatchEvent(made) } finally {
      // eslint-disable-next-line no-extend-native
      Function.prototype.call = native
    }
    expect(send).not.toHaveBeenCalled()
  })

  it('leaves the constructor its statics and what it makes a Notification', () => {
    const { window, FakeNotification } = page()
    expect(window.Notification.permission).toBe('granted')
    const made = new window.Notification('x')
    expect(made).toBeInstanceOf(FakeNotification)
    expect(made.constructor).toBe(window.Notification)
  })
})
