import { beforeEach, describe, expect, it, vi } from 'vitest'
import { app, fakeHost, FakeView, FakeWindow, pageOf, request, resetFakes, settle, turn } from './fake-electron.js'

vi.mock('electron', async () => (await import('./fake-electron.js')).electronFake)

const { createPopup } = await import('../popup.js')

beforeEach(resetFakes)

async function open (host = fakeHost(), parent = new FakeWindow()) {
  app.windows = [parent]
  const popup = createPopup(request(parent, host), () => {})
  await settle()
  return { popup, parent, host, page: pageOf(popup), view: FakeView.made.at(-1) as FakeView }
}

describe('the popup view', () => {
  it('is a sandboxed view of its session that can show no dialog and reports its preferred size', async () => {
    const { view } = await open()
    expect(view.options.webPreferences).toMatchObject({
      sandbox: true, contextIsolation: true, nodeIntegration: false, nodeIntegrationInWorker: false, enablePreferredSizeMode: true, disableDialogs: true
    })
    expect(view.options.webPreferences).toHaveProperty('session')
  })

  it('has its colour and round corners before the first pixel', async () => {
    app.dark = true
    const dark = await open()
    expect(dark.view.background).toBe('#202124')
    expect(dark.view.radius).toBe(8)
    app.dark = false
    expect((await open()).view.background).toBe('#ffffff')
  })

  it('is told of before its page loads, with its parent window', () => {
    const parent = new FakeWindow()
    let seen: unknown
    createPopup(request(parent, fakeHost()), (popup) => { seen = [popup.parent, pageOf(popup).loaded.length] })
    expect(seen).toEqual([parent, 0])
  })

  it('loads nothing when the listener for its creation fails', () => {
    expect(() => createPopup(request(new FakeWindow(), fakeHost()), () => { throw new Error('no policy') })).toThrow('no policy')
    expect(FakeView.made[0]?.webContents.loaded).toEqual([])
    expect(FakeView.made[0]?.webContents.closed).toBe(1)
  })

  it('loads nothing when the listener closes it', () => {
    createPopup(request(new FakeWindow(), fakeHost()), (popup) => { popup.destroy() })
    expect(FakeView.made[0]?.webContents.loaded).toEqual([])
  })

  it('shows after the load at its smallest size, placed before it is mounted, with the keyboard', async () => {
    const { host, page } = await open()
    expect(host.calls).toEqual(['place', 'mount'])
    expect(host.placed).toEqual([{ width: 25, height: 25 }])
    expect(page.focused).toBe(true)
  })

  it('shows even when the address fails to load', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const host = fakeHost()
    FakeView.nextPage = (page) => { page.load = async () => { throw new Error('ERR_FILE_NOT_FOUND') } }
    await open(host)
    expect(host.calls).toEqual(['place', 'mount'])
    expect(error).toHaveBeenCalled()
    error.mockRestore()
  })

  it('takes every preferred size, inside the limits, and mounts once', async () => {
    const { host, page } = await open()
    for (const size of [{ width: 111.9, height: 222 }, { width: 5000, height: 5000 }, { width: 1, height: Number.NaN }]) {
      page.emit('preferred-size-changed', {}, size)
    }
    expect(host.placed.slice(1)).toEqual([{ width: 111, height: 222 }, { width: 800, height: 600 }, { width: 25, height: 25 }])
    expect(host.calls.filter((call) => call === 'mount')).toHaveLength(1)
  })

  it('keeps a size reported before the load ended, and mounts for it', async () => {
    const host = fakeHost()
    FakeView.nextPage = (page) => { page.load = async () => { page.emit('preferred-size-changed', {}, { width: 111, height: 222 }) } }
    await open(host)
    expect(host.placed.every((size) => size.width === 111 && size.height === 222)).toBe(true)
    expect(host.calls.filter((call) => call === 'mount')).toHaveLength(1)
  })

  it('does not take the keyboard from another window of the browser, and closes at the next focus', async () => {
    const parent = new FakeWindow()
    parent.focused = false
    const other = new FakeWindow()
    app.windows = [parent, other]
    const popup = createPopup(request(parent, fakeHost()), () => {})
    await settle()
    expect(pageOf(popup).focused).toBe(false)
    other.emit('focus')
    await turn()
    expect(popup.isDestroyed()).toBe(true)
  })

  it('goes on top of its window by itself when the shell supplies no host', async () => {
    const parent = new FakeWindow()
    createPopup(request(parent, undefined), () => {})
    await settle()
    const view = FakeView.made[0] as FakeView
    expect(parent.contentView.children).toEqual([view])
    expect(view.bounds).toEqual({ x: 105, y: 55, width: 25, height: 25 })
  })

  it.each([['right', { x: 100, y: 55 }], ['top', { x: 105, y: -10 }]])('places itself by the alignment %s', async (alignment, at) => {
    createPopup(request(new FakeWindow(), undefined, alignment), () => {})
    await settle()
    expect(FakeView.made[0]?.bounds).toMatchObject(at)
  })
})

describe('a popup whose page reports no size', () => {
  async function measuring (measure: () => Promise<unknown>) {
    vi.useFakeTimers()
    const host = fakeHost()
    const parent = new FakeWindow()
    app.windows = [parent]
    FakeView.nextPage = (page) => { page.measure = measure }
    const popup = createPopup(request(parent, host), () => {})
    await vi.advanceTimersByTimeAsync(0)
    return { host, popup, page: pageOf(popup), parent }
  }

  it('is measured after 500 ms', async () => {
    const { host } = await measuring(async () => ({ width: 210.4, height: 130 }))
    await vi.advanceTimersByTimeAsync(500)
    expect(host.placed.at(-1)).toEqual({ width: 210, height: 130 })
    vi.useRealTimers()
  })

  it.each([['zero', async () => ({ width: 0, height: 0 })], ['an error', async () => { throw new Error('no') }]])('takes a default size for %s', async (_name, measure) => {
    const { host } = await measuring(measure)
    await vi.advanceTimersByTimeAsync(500)
    expect(host.placed.at(-1)).toEqual({ width: 320, height: 400 })
    vi.useRealTimers()
  })

  it('is measured four more times, keeping the size through a later failure', async () => {
    let answer: unknown = { width: 210, height: 130 }
    let asked = 0
    const { host } = await measuring(async () => { asked += 1; return answer })
    await vi.advanceTimersByTimeAsync(500)
    answer = null
    await vi.advanceTimersByTimeAsync(500)
    expect(host.placed.at(-1)).toEqual({ width: 210, height: 130 })
    answer = { width: 320, height: 480 }
    await vi.advanceTimersByTimeAsync(5000)
    expect(asked).toBe(5)
    expect(host.placed.at(-1)).toEqual({ width: 320, height: 480 })
    vi.useRealTimers()
  })

  it('lets a preferred size win, before or after a measurement', async () => {
    let asked = 0
    const { host, page } = await measuring(async () => { asked += 1; return { width: 210, height: 130 } })
    await vi.advanceTimersByTimeAsync(500)
    page.emit('preferred-size-changed', {}, { width: 111, height: 222 })
    await vi.advanceTimersByTimeAsync(5000)
    expect(asked).toBe(1)
    expect(host.placed.at(-1)).toEqual({ width: 111, height: 222 })
    vi.useRealTimers()
  })
})

describe('the measurement', () => {
  it('lays <html> out at max-content, takes the largest extent, and restores the style', async () => {
    const { MEASURE_SCRIPT } = await import('../popup-size.js')
    let style: string | null = 'color: red'
    const html = {
      style: { set width (value: string) { style = `${style ?? ''};width: ${value}` } },
      scrollWidth: 120, scrollHeight: 40,
      getAttribute: () => style,
      setAttribute: (_name: string, value: string) => { style = value },
      removeAttribute: () => { style = null },
      getBoundingClientRect: () => ({ width: style?.includes('max-content') === true ? 299.2 : 0, height: 50 })
    }
    const run = new Function('document', `return ${MEASURE_SCRIPT}`) as (document: unknown) => unknown
    expect(run({ documentElement: html, body: { scrollWidth: 80, scrollHeight: 419.5 } })).toEqual({ width: 300, height: 420 })
    expect(style).toBe('color: red')
  })
})
