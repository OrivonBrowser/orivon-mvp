import { beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeTab, FakeWindow } from './fakes.js'

const parents = new Map<unknown, unknown>()
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: (wc: unknown) => parents.has(wc) ? { getParentWindow: () => parents.get(wc) } : null }
}))

const { createCallerWindow } = await import('../caller-window.js')

const tabs = new Map<unknown, unknown>()
const popups = new Map<unknown, unknown>()
const panels = new Map<unknown, unknown>()
const callerWindow = createCallerWindow(
  { record: { windowOf: (wc: unknown) => tabs.get(wc) }, host: { windowOf: (wc: unknown) => panels.get(wc) } } as never,
  (wc) => popups.get(wc) as never
)
const page = (): any => new FakeTab({})
const frame = (sender: unknown): any => ({ type: 'frame', sender, extension: { id: 'x' } })

beforeEach(() => { for (const map of [tabs, popups, parents, panels]) map.clear() })

describe('the window a call comes from', () => {
  it.each([['its tab', tabs], ['its popup', popups], ['its own window', parents], ['what the shell knows', panels]])('is that of %s', (_name, map) => {
    const sender = page()
    const window = new FakeWindow()
    map.set(sender, window)
    expect(callerWindow(frame(sender))).toBe(window)
  })

  it('asks the tab, the popup, the parent, then the shell, and passes over a destroyed window', () => {
    const sender = page()
    const [a, b, c, d] = [new FakeWindow(), new FakeWindow(), new FakeWindow(), new FakeWindow()]
    tabs.set(sender, a)
    popups.set(sender, b)
    parents.set(sender, c)
    panels.set(sender, d)
    for (const window of [a, b, c, d]) {
      expect(callerWindow(frame(sender))).toBe(window)
      window.vanish()
    }
    expect(callerWindow(frame(sender))).toBeUndefined()
  })

  it('is none for a worker, a hidden page or a destroyed sender', () => {
    expect(callerWindow({ type: 'service-worker', sender: {}, extension: { id: 'x' } } as never)).toBeUndefined()
    expect(callerWindow(frame(page()))).toBeUndefined()
    const dead = page()
    tabs.set(dead, new FakeWindow())
    dead.vanish()
    expect(callerWindow(frame(dead))).toBeUndefined()
  })
})
