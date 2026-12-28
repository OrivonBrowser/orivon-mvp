// The listener channels: what they take, what they drop, and how long a subscription lasts.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setExtensionPolicy } from '../policy.js'
import { A, address, B, eventChannel, fakePage, frameEvent, listen, settle, setup, unlisten, workerEvent } from './router-fixtures.js'

vi.mock('electron', async () => (await import('./router-electron-mock.js')).electronMock())
afterEach(() => { vi.restoreAllMocks() })

const nameless = { toString: 0, valueOf: 0 }

describe('the listener channels', () => {
  it.each([
    ['event name', A, nameless],
    ['extension id', nameless, 'tabs.onUpdated'],
    ['both', undefined, 7]
  ])('drop a message whose %s is not text', (_name, id, event) => {
    const { router, session, start } = setup()
    const page = fakePage(session)
    for (const channel of [listen, unlisten]) expect(() => { channel(frameEvent(page), id, event) }).not.toThrow()
    router.send(undefined, 'tabs.onUpdated')
    router.send(undefined, '7')
    expect(page.send).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
  })

  it('neither add nor remove for a sender that is not the extension it names', () => {
    const { router, session } = setup()
    const page = fakePage(session)
    listen(frameEvent(page), A, 'e')
    listen(frameEvent(fakePage(session, address(B))), A, 'other')
    unlisten(frameEvent(page, address(B)), A, 'e')
    router.send(A, 'e')
    router.send(A, 'other')
    expect(page.send).toHaveBeenCalledOnce()
    setExtensionPolicy({ senderIs: () => false })
    unlisten(frameEvent(page), A, 'e')
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledTimes(2)
  })

  it('drop a sandbox page, an opaque origin and a frame that is gone', () => {
    const { router, session } = setup({ [A]: { sandbox: { pages: ['sandbox.html'] } } })
    const page = fakePage(session)
    listen(frameEvent(page, address(A, 'sandbox.html')), A, 'e')
    listen(frameEvent(page, address(A), 'null'), A, 'e')
    listen({ type: 'frame', sender: page, senderFrame: null }, A, 'e')
    router.send(A, 'e')
    expect(page.send).not.toHaveBeenCalled()
  })

  it('log and never throw, whatever goes wrong inside', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { session } = setup()
    const page = fakePage(session)
    page.once = () => { throw new Error('broken') }
    expect(() => { listen(frameEvent(page), A, 'e') }).not.toThrow()
    expect(logged).toHaveBeenCalled()
    expect(() => { listen({ type: 'frame', get sender (): never { throw new Error('gone') } }, A, 'e') }).not.toThrow()
  })

  it('count a repeat once, and one remove removes it', () => {
    const { router, session } = setup()
    const page = fakePage(session)
    listen(frameEvent(page), A, 'e')
    listen(frameEvent(page), A, 'e')
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledOnce()
    unlisten(frameEvent(page), A, 'e')
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledOnce()
  })

  it('forget all of an unloaded extension, pages and worker', async () => {
    const { router, session, start, unload, load } = setup()
    const page = fakePage(session)
    const other = fakePage(session, address(B))
    listen(frameEvent(page), A, 'e')
    listen(workerEvent(session), A, 'e')
    listen(frameEvent(other), B, 'e')
    unload(A)
    load(A)
    router.send(undefined, 'e')
    await settle()
    expect(page.send).not.toHaveBeenCalled()
    expect(start).not.toHaveBeenCalled()
    expect(other.send).toHaveBeenCalledOnce()
  })

  it('end with a destroyed page or a lost renderer, and hang one set of listeners on a page', () => {
    const { router, session } = setup()
    for (const ending of ['destroyed', 'render-process-gone']) {
      const page = fakePage(session)
      listen(frameEvent(page), A, 'e')
      listen(frameEvent(page), A, 'f')
      expect(page.listenerCount('did-navigate')).toBe(1)
      page.emit(ending)
      router.send(A, 'e')
      router.send(A, 'f')
      expect(page.send).not.toHaveBeenCalled()
    }
  })

  it('go with a main frame that shows another extension or a site, and stay within one extension', () => {
    const { router, session } = setup()
    const page = fakePage(session)
    listen(frameEvent(page), A, 'e')
    page.url = address(A, 'other.html')
    page.emit('did-navigate', {}, page.url)
    listen(frameEvent(page), A, 'e')
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledOnce()
    page.url = address(B)
    listen(frameEvent(page), B, 'e')
    page.emit('did-navigate', {}, page.url)
    page.url = address(A)
    router.send(A, 'e')
    expect(page.send).toHaveBeenCalledOnce()
    page.url = address(B)
    router.send(B, 'e', 'b')
    expect(page.send).toHaveBeenLastCalledWith(eventChannel('e'), 'b')
  })

  it('keep a worker\'s while it sleeps, and drop it when the worker takes it back', async () => {
    const { router, session, worker } = setup()
    listen(workerEvent(session), A, 'e')
    router.send(A, 'e', 1)
    await settle()
    expect(worker.send).toHaveBeenCalledWith(eventChannel('e'), 1)
    unlisten(workerEvent(session), A, 'e')
    router.send(A, 'e', 2)
    await settle()
    expect(worker.send).toHaveBeenCalledOnce()
  })
})
