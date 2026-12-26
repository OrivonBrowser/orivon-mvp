// What an event reaches: filtered for each listener, woken workers in order, and nothing that throws.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { resetExtensionPolicy, setExtensionPolicy } from '../policy.js'
import { A, address, B, eventChannel, fakePage, frameEvent, listen, settle, setup, workerEvent } from './router-fixtures.js'

vi.mock('electron', async () => (await import('./router-electron-mock.js')).electronMock())
afterEach(() => { vi.restoreAllMocks() })

describe('sending an event', () => {
  it('goes to every listener, or to those of one extension, in the order they subscribed', () => {
    const { router, session } = setup()
    const order: string[] = []
    const pages = [fakePage(session), fakePage(session, address(B)), fakePage(session)]
    pages.forEach((page, index) => {
      page.send = vi.fn(() => { order.push(String(index)) })
      listen(frameEvent(page), index === 1 ? B : A, 'e')
    })
    router.send(undefined, 'e')
    router.send(B, 'e')
    router.send(A, 'other')
    expect(order).toEqual(['0', '1', '2', '1'])
  })

  it('reaches nobody before the browser supplies a filter', () => {
    const { router, session } = setup()
    const page = fakePage(session)
    listen(frameEvent(page), A, 'e')
    resetExtensionPolicy()
    router.send(A, 'e')
    expect(page.send).not.toHaveBeenCalled()
  })

  it('gives each listener what the filter allows it, and leaves the others\' copy alone', () => {
    const C = 'c'.repeat(32)
    const { router, session } = setup({ [A]: {}, [B]: {}, [C]: {} })
    const [stripped, full, refused] = [fakePage(session), fakePage(session, address(B)), fakePage(session, address(C))]
    for (const [page, id] of [[stripped, A], [full, B], [refused, C]] as const) listen(frameEvent(page), id, 'tabs.onUpdated')
    setExtensionPolicy({ filterEvent: (id, _event, args) => id === C ? undefined : id === A ? [args[0], {}] : args })
    router.send(undefined, 'tabs.onUpdated', 1, { url: 'https://a.example/' })
    expect(stripped.send).toHaveBeenCalledWith(eventChannel('tabs.onUpdated'), 1, {})
    expect(full.send).toHaveBeenCalledWith(eventChannel('tabs.onUpdated'), 1, { url: 'https://a.example/' })
    expect(refused.send).not.toHaveBeenCalled()
  })

  it('passes over a page that is gone, cannot be read or throws, and goes on', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { router, session } = setup()
    const [destroyed, disposed, throwing, loading, last] = [fakePage(session), fakePage(session), fakePage(session), fakePage(session), fakePage(session)]
    for (const page of [destroyed, disposed, throwing, loading, last]) listen(frameEvent(page), A, 'e')
    destroyed.isDestroyed = () => true
    Object.defineProperty(disposed, 'mainFrame', { value: { get url (): string { throw new Error('disposed') } } })
    throwing.send = vi.fn(() => { throw new Error('gone') })
    loading.url = 'https://a.example/'
    expect(() => { router.send(A, 'e', 4) }).not.toThrow()
    expect(destroyed.send).not.toHaveBeenCalled()
    expect(disposed.send).not.toHaveBeenCalled()
    expect(loading.send).not.toHaveBeenCalled()
    expect(last.send).toHaveBeenCalledWith(eventChannel('e'), 4)
  })

  it('does not throw when the filter does', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { router, session } = setup()
    listen(frameEvent(fakePage(session)), A, 'e')
    setExtensionPolicy({ filterEvent: () => { throw new Error('filter') } })
    expect(() => { router.send(A, 'e') }).not.toThrow()
  })

  it('wakes a worker only for a listener, and keeps the order when one waking is slower', async () => {
    const { router, session, start, worker } = setup()
    router.send(undefined, 'e')
    expect(start).not.toHaveBeenCalled()
    listen(workerEvent(session), A, 'e')
    let wake = (): void => {}
    start.mockImplementationOnce(async () => await new Promise((resolve) => { wake = () => { resolve(worker) } }))
    router.send(A, 'e', 1)
    router.send(A, 'e', 2)
    await settle()
    expect(worker.send).not.toHaveBeenCalled()
    wake()
    await settle()
    expect(worker.send.mock.calls).toEqual([[eventChannel('e'), 1], [eventChannel('e'), 2]])
    expect(start).toHaveBeenCalledWith(address(A, ''))
  })

  it('logs a worker that will not start, and the next event still goes', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { router, session, start, worker } = setup()
    listen(workerEvent(session), A, 'e')
    start.mockRejectedValueOnce(new Error('no worker'))
    router.send(A, 'e', 1)
    router.send(A, 'e', 2)
    await settle()
    expect(logged).toHaveBeenCalledOnce()
    expect(worker.send.mock.calls).toEqual([[eventChannel('e'), 2]])
  })

  it('waits a few seconds at most for a worker event before it', async () => {
    vi.useFakeTimers()
    const { router, session, start, worker } = setup()
    listen(workerEvent(session), A, 'e')
    start.mockImplementationOnce(async () => await new Promise(() => {}))
    router.send(A, 'e', 1)
    router.send(A, 'e', 2)
    router.send(A, 'e', 3)
    await vi.advanceTimersByTimeAsync(4000)
    expect(worker.send).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(2000)
    expect(worker.send.mock.calls).toEqual([[eventChannel('e'), 2], [eventChannel('e'), 3]])
    vi.useRealTimers()
  })

  it('drops an extension\'s line of events when it is unloaded', async () => {
    const { router, session, start, worker, load, unload } = setup()
    listen(workerEvent(session), A, 'e')
    start.mockImplementationOnce(async () => await new Promise(() => {}))
    router.send(A, 'e', 1)
    unload(A)
    load(A)
    listen(workerEvent(session), A, 'e')
    router.send(A, 'e', 2)
    await settle()
    expect(worker.send.mock.calls).toEqual([[eventChannel('e'), 2]])
  })
})
