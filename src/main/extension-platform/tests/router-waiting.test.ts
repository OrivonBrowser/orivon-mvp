// A page can speak before its extension is listed as loaded: one shared wait, then the call or the subscription goes on.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { A, address, B, call, eventChannel, fakePage, frameEvent, listen, settle, setup, unlisten } from './router-fixtures.js'

vi.mock('electron', async () => (await import('./router-electron-mock.js')).electronMock())
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('while an extension is still loading', () => {
  it('runs the call once it has loaded', async () => {
    const { router, session, load } = setup({})
    const run = vi.fn(() => 'done')
    router.handle('tabs.query', run)
    const reply = call(frameEvent(fakePage(session)), A, 'tabs.query')
    await settle()
    expect(run).not.toHaveBeenCalled()
    load(B)
    load(A)
    await expect(reply).resolves.toBe('done')
  })

  it('refuses after two seconds', async () => {
    vi.useFakeTimers()
    const { router, session } = setup({})
    router.handle('tabs.query', vi.fn())
    const refused = expect(call(frameEvent(fakePage(session)), A, 'tabs.query')).rejects.toThrow('tabs.query was sent from an unknown extension context')
    await vi.advanceTimersByTimeAsync(2000)
    await refused
    expect(session.extensions.listenerCount('extension-loaded')).toBe(0)
  })

  it('shares one wait between calls and subscriptions, and a later call starts a new one', async () => {
    const { router, session, load, unload } = setup({})
    router.handle('tabs.query', () => 'done')
    const [one, two] = [fakePage(session), fakePage(session, address(A, 'options.html'))]
    const reply = call(frameEvent(one), A, 'tabs.query')
    listen(frameEvent(one), A, 'runtime.onMessage')
    listen(frameEvent(two), A, 'runtime.onMessage')
    expect(session.extensions.listenerCount('extension-loaded')).toBe(1)
    load(A)
    await reply
    await settle()
    expect(session.extensions.listenerCount('extension-loaded')).toBe(0)
    router.send(A, 'runtime.onMessage', 'payload')
    expect(one.send).toHaveBeenCalledWith(eventChannel('runtime.onMessage'), 'payload')
    expect(two.send).toHaveBeenCalledTimes(1)
    unload(A)
    void call(frameEvent(one), A, 'tabs.query')
    expect(session.extensions.listenerCount('extension-loaded')).toBe(1)
  })

  it('records a subscription within the same tick when the extension is loaded already', () => {
    const { router, session } = setup()
    const page = fakePage(session)
    listen(frameEvent(page), A, 'tabs.onUpdated')
    router.send(A, 'tabs.onUpdated', 1)
    expect(page.send).toHaveBeenCalledOnce()
  })

  it('lets a remove take back a waiting add, and only the add of the same subscriber', async () => {
    const { router, session, load } = setup({})
    const [one, two] = [fakePage(session), fakePage(session)]
    listen(frameEvent(one), A, 'runtime.onMessage')
    unlisten(frameEvent(one), A, 'runtime.onMessage')
    listen(frameEvent(two), A, 'runtime.onMessage')
    unlisten(frameEvent(one), A, 'runtime.onMessage')
    load(A)
    await settle()
    router.send(A, 'runtime.onMessage')
    expect(one.send).not.toHaveBeenCalled()
    expect(two.send).toHaveBeenCalledOnce()
  })

  it('takes an add again after a remove, once', async () => {
    const { router, session, load } = setup({})
    const page = fakePage(session)
    listen(frameEvent(page), A, 'e')
    unlisten(frameEvent(page), A, 'e')
    listen(frameEvent(page), A, 'e')
    listen(frameEvent(page), A, 'e')
    load(A)
    await settle()
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledOnce()
  })

  it('drops a waiting add whose page left or closed, and one whose extension never comes', async () => {
    vi.useFakeTimers()
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { router, session, load } = setup({})
    const [left, gone, never] = [fakePage(session), fakePage(session), fakePage(session, address(B))]
    listen(frameEvent(left), A, 'e')
    listen(frameEvent(gone), A, 'e')
    listen(frameEvent(never), B, 'e')
    left.emit('did-navigate', {}, 'https://a.example/')
    gone.emit('destroyed')
    await vi.advanceTimersByTimeAsync(2000)
    load(A)
    load(B)
    router.send(undefined, 'e')
    expect(left.send).not.toHaveBeenCalled()
    expect(gone.send).not.toHaveBeenCalled()
    expect(never.send).not.toHaveBeenCalled()
    expect(logged).toHaveBeenCalledOnce()
  })

  it('drops a waiting add of a sandbox page once the manifest shows it is one', async () => {
    const { router, session, load } = setup({})
    const page = fakePage(session, address(A, 'sandbox.html'))
    listen(frameEvent(page), A, 'e')
    load(A, { sandbox: { pages: ['sandbox.html'] } })
    await settle()
    router.send(A, 'e')
    expect(page.send).not.toHaveBeenCalled()
  })
})
