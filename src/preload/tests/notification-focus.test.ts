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
  wrapNotificationFocus(send, () => null)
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

describe('Notification.permission for a site the person has not decided about', () => {
  function read (native: 'granted' | 'denied', known: unknown, requested: 'granted' | 'denied' = 'denied') {
    class FakeNotification extends EventTarget {
      static get permission (): string { return native }
      static async requestPermission (): Promise<string> { return requested }
    }
    vi.stubGlobal('window', { focus: vi.fn(), Notification: FakeNotification })
    vi.stubGlobal('Notification', FakeNotification)
    const ask = vi.fn(() => known)
    wrapNotificationFocus(vi.fn(), ask)
    return { made: (window as unknown as { Notification: typeof FakeNotification }).Notification, ask }
  }

  it('reads default where the engine says denied and main says nobody decided', () => {
    expect(read('denied', 'default').made.permission).toBe('default')
  })

  it('keeps the engine\'s answer otherwise, and asks main only about a denied', () => {
    expect(read('denied', 'denied').made.permission).toBe('denied')
    expect(read('denied', null).made.permission).toBe('denied')
    expect(read('denied', 'granted').made.permission).toBe('denied')
    const granted = read('granted', 'default')
    expect(granted.made.permission).toBe('granted')
    expect(granted.ask).not.toHaveBeenCalled()
  })

  it('asks nothing until the page reads it', () => {
    expect(read('denied', 'default').ask).not.toHaveBeenCalled()
  })

  it('has requestPermission answer default for a question closed without a choice, to the promise and the callback', async () => {
    const { made } = read('denied', 'default')
    const heard: string[] = []
    const answered = (made.requestPermission as unknown as (done: (state: string) => void) => Promise<string>)((state) => { heard.push(state) })
    expect(await answered).toBe('default')
    expect(heard).toEqual(['default'])
    expect(await read('denied', 'denied').made.requestPermission()).toBe('denied')
    expect(await read('denied', 'default', 'granted').made.requestPermission()).toBe('granted')
  })
})

describe('what a page reads of the stand-ins', () => {
  const nativeText = (f: unknown): boolean => /\{\s*\[native code\]\s*\}$/.test(Function.prototype.toString.call(f))

  it('keeps each replaced function\'s name, length and native source text', () => {
    class FakeNotification extends EventTarget {
      static get permission (): string { return 'denied' }
      static async requestPermission (): Promise<string> { return 'denied' }
    }
    vi.stubGlobal('window', { focus: Math.max, Notification: FakeNotification })
    vi.stubGlobal('Notification', FakeNotification)
    wrapNotificationFocus(vi.fn(), () => null)
    expect(window.focus.name).toBe('max')
    expect(window.focus.length).toBe(2)
    expect(nativeText(window.focus)).toBe(true)
    const made = (window as unknown as { Notification: typeof FakeNotification }).Notification
    const permission = Object.getOwnPropertyDescriptor(made, 'permission')?.get
    expect([permission?.name, nativeText(permission)]).toEqual(['get permission', true])
    expect([made.requestPermission.name, made.requestPermission.length, nativeText(made.requestPermission)]).toEqual(['requestPermission', 0, true])
  })
})
