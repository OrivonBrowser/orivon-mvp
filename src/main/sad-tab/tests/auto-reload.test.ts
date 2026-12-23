import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WebContents } from 'electron'
import type { SlotAsk } from '../../overlays/tab-slots.js'
import type { ShellWindow } from '../../shell/window-registry.js'
import { CHANGED_DELAY_MS, MOST_AUTO_RELOADS, MOST_RELOADS, NETWORK_DELAYS_MS, Reloads } from '../auto-reload.js'
import { loadErrorsShown, watchLoadErrors } from '../load-error-watch.js'
import { onlineAgain, ONLINE_LOOK_MS } from '../online-again.js'

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(console, 'info').mockImplementation(() => {}) })
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

const URL_ = 'http://site.example/'
const HOUR = 3_600_000

function setup (options: { method?: string | undefined } = {}) {
  const contents = Object.assign(new EventEmitter(), { getURL: () => URL_, id: 7, isDestroyed: () => false })
  const state = { active: 't1', online: true }
  const listeners = new Set<() => void>()
  const asks: Array<SlotAsk & { payload: { again?: boolean, code: number } }> = []
  const cancel = vi.fn()
  const reload = vi.fn()
  const window = { tabs: { partitionOf: () => undefined, reload, getState: () => ({ activeTabId: state.active }) } } as unknown as ShellWindow
  watchLoadErrors(contents as unknown as WebContents, {
    findTab: () => ({ window, tabId: 't1' }),
    ask: (ask) => { asks.push(ask as typeof asks[number]); return { cancel } },
    online: () => state.online,
    whenOnline: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    method: () => 'method' in options ? options.method : 'GET'
  })
  const start = (): void => { contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false }) }
  const fail = (code: number): void => {
    contents.emit('did-fail-provisional-load', {}, code, 'ERR_X', URL_, true)
    contents.emit('did-fail-load', {}, code, 'ERR_X', URL_, true)
  }
  return {
    contents, state, asks, cancel, reload, listeners, start, fail,
    comeOnline: () => { for (const listener of [...listeners]) listener() },
    /** Fails, lets the wait run out, and lets the reload it brings start its navigation, `rounds` times. */
    failing: (code: number, rounds: number): void => {
      for (let round = 0; round < rounds; round += 1) {
        const before = reload.mock.calls.length
        fail(code)
        vi.advanceTimersByTime(HOUR)
        if (reload.mock.calls.length > before) start()
      }
    }
  }
}

describe('a load the network failed', () => {
  it('is made again a second after a change of network, three times running at most, and then the sheet stays without saying so', () => {
    const s = setup()
    s.fail(-21)
    vi.advanceTimersByTime(CHANGED_DELAY_MS - 1)
    expect(s.reload).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(s.reload.mock.calls).toEqual([['t1']])
    s.start()
    s.failing(-21, 10)
    expect(s.reload).toHaveBeenCalledTimes(MOST_RELOADS)
    expect(s.asks.map((ask) => ask.payload.again === true)).toEqual([true, false])
  })

  it('waits longer each time, and stops after the last wait', () => {
    const s = setup()
    for (const wait of NETWORK_DELAYS_MS) {
      const before = s.reload.mock.calls.length
      s.fail(-102)
      vi.advanceTimersByTime(wait - 1)
      expect(s.reload, String(wait)).toHaveBeenCalledTimes(before)
      vi.advanceTimersByTime(1)
      expect(s.reload, String(wait)).toHaveBeenCalledTimes(before + 1)
      s.start()
    }
    s.failing(-102, 10)
    expect(s.reload).toHaveBeenCalledTimes(NETWORK_DELAYS_MS.length)
  })

  it('has one bound for all the reasons together, so nothing can keep a tab reloading', () => {
    const s = setup()
    for (let round = 0; round < 50; round += 1) s.failing(round % 2 === 0 ? -21 : -102, 1)
    expect(s.reload.mock.calls.length).toBeLessThanOrEqual(MOST_AUTO_RELOADS)
    const reloads = new Reloads()
    let made = 0
    for (let round = 0; round < 1_000; round += 1) {
      const code = [-21, -102, -105, -118][round % 4] as number
      const wait = reloads.plan(URL_, code, round % 7 === 0 ? 'untold' : undefined)
      if (wait !== undefined) { reloads.made(code, wait); made += 1 }
    }
    expect(made).toBeLessThanOrEqual(MOST_AUTO_RELOADS)
  })

  it('starts the count over when somebody else loads the page', () => {
    const s = setup()
    s.failing(-21, 5)
    s.start()
    s.failing(-21, 5)
    expect(s.reload).toHaveBeenCalledTimes(MOST_RELOADS * 2)
  })

  it('takes the sheet away when the page comes, and keeps it while a reload of its own is under way', () => {
    const s = setup()
    s.fail(-102)
    vi.advanceTimersByTime(HOUR)
    s.start()
    expect(s.cancel).not.toHaveBeenCalled()
    s.contents.emit('did-navigate')
    expect(s.cancel).toHaveBeenCalledOnce()
    expect(s.listeners.size).toBe(0)
  })

  it('keeps the sheet for an error page announced as a navigation', () => {
    const s = setup()
    s.fail(-102)
    vi.advanceTimersByTime(HOUR)
    s.start()
    s.contents.emit('did-fail-provisional-load', {}, -102, 'ERR_X', URL_, true)
    s.contents.emit('did-navigate')
    expect(s.cancel).not.toHaveBeenCalled()
  })

  it('is not made again for a load the person stopped, and the sheet stops saying it would be', () => {
    const s = setup()
    s.fail(-102)
    vi.advanceTimersByTime(HOUR)
    s.start()
    s.fail(-3)
    vi.advanceTimersByTime(HOUR)
    s.comeOnline()
    expect(s.reload).toHaveBeenCalledOnce()
    expect(s.asks.at(-1)?.payload.again).toBe(false)
  })

  it('is not made again for a form that was sent, or a request whose method was not seen', () => {
    for (const method of ['POST', undefined]) {
      const s = setup({ method })
      for (const code of [-21, -102, -106]) s.failing(code, 1)
      s.comeOnline()
      expect(s.reload, String(method)).not.toHaveBeenCalled()
      expect(s.asks.some((ask) => ask.payload.again === true)).toBe(false)
    }
  })

  it('is not made again for a certificate, a block, an HTTP answer with no body, too many redirects or an unreadable answer', () => {
    const s = setup()
    for (const code of [-202, -20, -379, -310, -320, -300, -6]) s.failing(code, 1)
    s.comeOnline()
    expect(s.reload).not.toHaveBeenCalled()
  })

  it('is dropped when the tab moves on', () => {
    const s = setup()
    s.fail(-102)
    s.start()
    vi.advanceTimersByTime(HOUR)
    s.comeOnline()
    expect(s.reload).not.toHaveBeenCalled()
    expect(s.listeners.size).toBe(0)
  })

  it('waits while the computer is offline, and is made at once when it is back', () => {
    const s = setup()
    s.state.online = false
    s.fail(-106)
    vi.advanceTimersByTime(HOUR)
    expect(s.reload).not.toHaveBeenCalled()
    s.state.online = true
    s.comeOnline()
    s.comeOnline()
    expect(s.reload).toHaveBeenCalledOnce()
  })

  it('is made after a change of network in a tab that is not the one shown too', () => {
    const s = setup()
    s.state.active = 't2'
    s.fail(-21)
    vi.advanceTimersByTime(CHANGED_DELAY_MS)
    expect(s.reload.mock.calls).toEqual([['t1']])
  })

  it('waits while another tab is shown, and is made when this one is shown again', () => {
    const s = setup()
    s.state.active = 't2'
    s.fail(-102)
    vi.advanceTimersByTime(HOUR)
    loadErrorsShown(s.contents as unknown as WebContents)
    expect(s.reload).not.toHaveBeenCalled()
    s.state.active = 't1'
    loadErrorsShown(s.contents as unknown as WebContents)
    loadErrorsShown(s.contents as unknown as WebContents)
    expect(s.reload).toHaveBeenCalledOnce()
  })
})

describe('hearing that the computer is back', () => {
  it('looks only while somebody waits, and tells on the change to online and on waking with a network', () => {
    let online = false
    let resume = (): void => {}
    const listener = vi.fn()
    const subscribe = onlineAgain({ online: () => online, onResume: (next) => { resume = next } })
    expect(vi.getTimerCount()).toBe(0)
    const stop = subscribe(listener)
    vi.advanceTimersByTime(ONLINE_LOOK_MS * 3)
    expect(listener).not.toHaveBeenCalled()
    online = true
    vi.advanceTimersByTime(ONLINE_LOOK_MS * 3)
    expect(listener).toHaveBeenCalledOnce()
    resume()
    expect(listener).toHaveBeenCalledTimes(2)
    online = false
    resume()
    expect(listener).toHaveBeenCalledTimes(2)
    stop()
    expect(vi.getTimerCount()).toBe(0)
  })
})
