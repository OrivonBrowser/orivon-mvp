import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { captureRedirect, openedInFront } from '../redirect-capture.js'
import type { OpenedTab } from '../redirect-capture.js'

const BACK = 'http://127.0.0.1:1455/auth/callback'
const matches = (address: string): boolean => address.startsWith(BACK)

class FakeContents extends EventEmitter {
  destroyed = false
  isDestroyed (): boolean { return this.destroyed }
}

function tab () {
  const contents = new FakeContents()
  const closed: number[] = []
  const opened: OpenedTab = { contents: contents as never, close: () => { closed.push(1); contents.destroyed = true } }
  /** Raises a navigation event the way Electron does, and says whether the page's navigation was stopped. */
  const navigate = (event: string, url: string, isMainFrame = true): boolean => {
    let stopped = false
    contents.emit(event, { url, isMainFrame, preventDefault: () => { stopped = true } })
    return stopped
  }
  return { contents, opened, closed, navigate }
}

describe('taking the address a page sends the browser back to', () => {
  it('stops a redirect to the address before it is requested, and resolves with it', async () => {
    const t = tab()
    const taken = captureRedirect(t.opened, matches, new AbortController().signal)
    expect(t.navigate('will-redirect', 'https://auth.openai.com/step')).toBe(false)
    expect(t.navigate('will-redirect', `${BACK}?code=c&state=s`)).toBe(true)
    expect(await taken).toBe(`${BACK}?code=c&state=s`)
    expect(t.closed).toHaveLength(1)
  })

  it('stops a navigation the page starts itself in the same way', async () => {
    const t = tab()
    const taken = captureRedirect(t.opened, matches, new AbortController().signal)
    expect(t.navigate('will-navigate', `${BACK}?code=c`)).toBe(true)
    expect(await taken).toBe(`${BACK}?code=c`)
  })

  it('stops a frame that is sent there without taking its address, so nothing ever requests it', async () => {
    const t = tab()
    const controller = new AbortController()
    const taken = captureRedirect(t.opened, matches, controller.signal)
    expect(t.navigate('will-frame-navigate', `${BACK}?code=stolen`, false)).toBe(true)
    expect(t.closed).toHaveLength(0)
    controller.abort()
    expect(await taken).toBeUndefined()
  })

  it('lets every other address go on', async () => {
    const t = tab()
    const controller = new AbortController()
    const taken = captureRedirect(t.opened, matches, controller.signal)
    expect(t.navigate('will-navigate', 'https://auth.openai.com/api/accounts/authorize')).toBe(false)
    expect(t.navigate('will-redirect', 'http://localhost:1455/auth/callback?code=c')).toBe(false)
    expect(t.navigate('will-redirect', 'http://127.0.0.1:1455/other')).toBe(false)
    controller.abort()
    expect(await taken).toBeUndefined()
  })

  it('resolves with nothing when the person closes the tab, and when the time runs out, closing the tab then', async () => {
    const closedByPerson = tab()
    const first = captureRedirect(closedByPerson.opened, matches, new AbortController().signal)
    closedByPerson.contents.destroyed = true
    closedByPerson.contents.emit('destroyed')
    expect(await first).toBeUndefined()
    expect(closedByPerson.closed).toHaveLength(0)

    const slow = tab()
    const controller = new AbortController()
    const second = captureRedirect(slow.opened, matches, controller.signal)
    controller.abort()
    expect(await second).toBeUndefined()
    expect(slow.closed).toHaveLength(1)
  })

  it('answers once, and listens to nothing after it', async () => {
    const t = tab()
    const taken = captureRedirect(t.opened, matches, new AbortController().signal)
    t.navigate('will-redirect', `${BACK}?code=one`)
    expect(await taken).toBe(`${BACK}?code=one`)
    expect(t.contents.listenerCount('will-redirect')).toBe(0)
    expect(t.contents.listenerCount('will-navigate')).toBe(0)
  })

  it('closes a tab that was ended before it was handed over', async () => {
    const t = tab()
    const controller = new AbortController()
    controller.abort()
    expect(await captureRedirect(t.opened, matches, controller.signal)).toBeUndefined()
    expect(t.closed).toHaveLength(1)
  })
})

describe('opening the tab', () => {
  it('opens the address in the window the person is using and gives a tab that closes it', () => {
    const opened: string[] = []
    const closed: string[] = []
    const contents = new FakeContents()
    const windows = { focused: () => ({ tabs: { openTrusted: (url?: string) => { opened.push(url ?? ''); return ['tab-1', contents as never] as [string, never] }, closeTab: (id: string) => { closed.push(id) } } }) }
    const tab = openedInFront(windows as never, 'https://auth.openai.com/authorize')
    expect(opened).toEqual(['https://auth.openai.com/authorize'])
    tab?.close()
    expect(closed).toEqual(['tab-1'])
  })

  it('opens nothing when there is no window or no room', () => {
    expect(openedInFront({ focused: () => undefined }, 'https://auth.openai.com/authorize')).toBeUndefined()
    expect(openedInFront({ focused: () => ({ tabs: { openTrusted: () => undefined, closeTab: () => {} } }) } as never, 'https://auth.openai.com/authorize')).toBeUndefined()
  })
})
