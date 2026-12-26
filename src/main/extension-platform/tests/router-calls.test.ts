// Who may call what: the checks of a call, in their order, and the two tables of handlers.
import { describe, expect, it, vi } from 'vitest'
import { setExtensionPolicy } from '../policy.js'
import { A, address, B, call, fakePage, fakeSession, frameEvent, setup, toolbarCall, workerEvent } from './router-fixtures.js'
import { ipc } from './router-electron-mock.js'
import { callingExtensionId } from '../calling-extension.js'
import { createMessageRouter } from '../message-router.js'

vi.mock('electron', async () => (await import('./router-electron-mock.js')).electronMock())

describe('a call of an extension', () => {
  it('answers the extension\'s own page and worker, with the extension in the call', async () => {
    const { router, session } = setup()
    const run = vi.fn((made: any, value: number) => `${String(made.type)} ${String(made.extension.id)} ${String(value)}`)
    router.handle('tabs.query', run)
    const page = fakePage(session)
    await expect(call(frameEvent(page), A, 'tabs.query', 1)).resolves.toBe(`frame ${A} 1`)
    await expect(call(workerEvent(session), A, 'tabs.query', 2)).resolves.toBe(`service-worker ${A} 2`)
    expect(run.mock.calls[0]?.[0]).toMatchObject({ sender: page })
  })

  it.each([
    ['a web page', B, 'https://a.example/'],
    ['another extension claiming this id', A, address(B)],
    ['no id', undefined, address(A)],
    ['an id that is no text', { toString: 0 }, address(A)]
  ])('refuses %s', async (_name, claimed, url) => {
    const { router, session } = setup()
    const run = vi.fn()
    router.handle('tabs.create', run)
    await expect(call(frameEvent(fakePage(session, url)), claimed, 'tabs.create')).rejects.toThrow(/tabs\.create refused: sender is not extension/)
    expect(run).not.toHaveBeenCalled()
  })

  it('refuses while the browser has not supplied its sender check, and when that check throws', async () => {
    const { router, session } = setup()
    router.handle('tabs.query', vi.fn())
    for (const senderIs of [() => false, () => { throw new Error('gone') }]) {
      setExtensionPolicy({ senderIs })
      await expect(call(frameEvent(fakePage(session)), A, 'tabs.query')).rejects.toThrow(/refused/)
    }
  })

  it('names a call nobody registered, a name that is no text included, and takes the last registration', async () => {
    const { router, session } = setup()
    router.handle('a.b', () => 'first')
    router.handle('a.b', () => 'second')
    const page = fakePage(session)
    await expect(call(frameEvent(page), A, 'a.b')).resolves.toBe('second')
    for (const name of ['a.c', '__proto__', { toString: 0 }]) {
      await expect(call(frameEvent(page), A, name)).rejects.toThrow(/is not a registered handler/)
    }
  })

  it('checks the sender before it says anything about the name', async () => {
    const { session } = setup()
    await expect(call(frameEvent(fakePage(session, 'https://a.example/')), A, 'a.nothing')).rejects.toThrow(/sender is not extension/)
  })

  it('refuses an opaque origin, a frame that is gone, and a declared sandbox page', async () => {
    const { router, session } = setup({ [A]: { sandbox: { pages: ['sandbox.html'] } } })
    const run = vi.fn()
    router.handle('tabs.query', run)
    const page = fakePage(session)
    await expect(call(frameEvent(page, address(A), 'null'), A, 'tabs.query')).rejects.toThrow(/opaque origin/)
    await expect(call({ type: 'frame', sender: page, senderFrame: null }, A, 'tabs.query')).rejects.toThrow(/refused/)
    for (const path of ['sandbox.html', '/sandbox.html']) {
      await expect(call(frameEvent(page, address(A, path)), A, 'tabs.query')).rejects.toThrow(/declared sandbox page/)
    }
    expect(run).not.toHaveBeenCalled()
    await call(frameEvent(page, address(A, 'popup.html')), A, 'tabs.query')
    await call(workerEvent(session), A, 'tabs.query')
    expect(run).toHaveBeenCalledTimes(2)
  })

  it('refuses without the permission the browser says the extension holds, and checks none where none is asked', async () => {
    const { router, session } = setup({ [A]: { permissions: ['cookies'] } })
    const run = vi.fn(() => 'ok')
    router.handle('cookies.get', run, { permission: 'cookies' })
    router.handle('tabs.query', run)
    const event = frameEvent(fakePage(session))
    await expect(call(event, A, 'cookies.get')).rejects.toThrow('cookies.get requires an extension with cookies permissions')
    await expect(call(event, A, 'tabs.query')).resolves.toBe('ok')
    setExtensionPolicy({ holds: (id, permission) => id === A && permission === 'cookies' })
    await expect(call(event, A, 'cookies.get')).resolves.toBe('ok')
  })

  it('passes on what the handler throws', async () => {
    const { router, session } = setup()
    router.handle('a.b', () => { throw new Error('no such tab') })
    await expect(call(frameEvent(fakePage(session)), A, 'a.b')).rejects.toThrow('no such tab')
  })

  it('names the calling extension across awaits, apart for calls side by side, and nobody outside', async () => {
    const { router, session } = setup()
    const seen: Array<string | undefined> = []
    router.handle('a.b', async () => {
      seen.push(callingExtensionId())
      await new Promise((resolve) => setImmediate(resolve))
      seen.push(callingExtensionId())
    })
    expect(callingExtensionId()).toBeUndefined()
    await Promise.all([
      call(frameEvent(fakePage(session)), A, 'a.b'),
      call(frameEvent(fakePage(session, address(B))), B, 'a.b')
    ])
    expect(seen).toEqual([A, B, A, B])
    expect(callingExtensionId()).toBeUndefined()
  })

  it('answers nothing to a session with no router, and each session by its own handlers', async () => {
    const one = setup()
    const two = setup()
    one.router.handle('a.b', () => 'one')
    two.router.handle('a.b', () => 'two')
    await expect(call(frameEvent(fakePage(one.session)), A, 'a.b')).resolves.toBe('one')
    await expect(call(frameEvent(fakePage(two.session)), A, 'a.b')).resolves.toBe('two')
    await expect(call(frameEvent(fakePage(fakeSession().session)), A, 'a.b')).resolves.toBeUndefined()
    expect([...ipc.handled.keys()]).toHaveLength(2)
  })
})

describe('a call of the toolbar', () => {
  const toolbarPage = (): any => fakePage(fakeSession().session, 'file:///shell.html')

  it('runs on the session it names, and on the sender\'s own for _self, with nobody as the caller', async () => {
    const { router, session } = setup()
    const run = vi.fn((_sender: unknown, value: unknown) => [value, callingExtensionId()])
    router.handleToolbar('state', run)
    const toolbar = toolbarPage()
    setExtensionPolicy({ isToolbar: (sender) => sender === toolbar, sessionNamed: () => session })
    await expect(toolbarCall({ type: 'frame', sender: toolbar }, 'persist:x', 'state', 7)).resolves.toEqual([7, undefined])
    expect(run.mock.calls[0]?.[0]).toBe(toolbar)

    const own = setup()
    own.router.handleToolbar('state', () => 'own')
    const inOwn = fakePage(own.session, 'file:///shell.html')
    setExtensionPolicy({ isToolbar: () => true })
    await expect(toolbarCall({ type: 'frame', sender: inOwn }, '_self', 'state')).resolves.toBe('own')
  })

  it('is refused from anything that is not the toolbar, a worker included', async () => {
    const { router, session } = setup()
    const run = vi.fn()
    router.handleToolbar('press', run)
    const named = vi.fn(() => session)
    setExtensionPolicy({ sessionNamed: named })
    await expect(toolbarCall(frameEvent(fakePage(session)), '_self', 'press')).rejects.toThrow('press refused: sender is not allowed to call a remote session')
    setExtensionPolicy({ isToolbar: () => true })
    await expect(toolbarCall(workerEvent(session), '_self', 'press')).rejects.toThrow(/refused/)
    await expect(toolbarCall({ type: 'frame', sender: toolbarPage() }, 7, 'press')).rejects.toThrow(/refused/)
    expect(run).not.toHaveBeenCalled()
    expect(named).not.toHaveBeenCalled()
  })

  it('keeps the two tables apart', async () => {
    const { router, session } = setup()
    router.handle('tabs.query', vi.fn())
    router.handleToolbar('press', vi.fn())
    setExtensionPolicy({ isToolbar: () => true, sessionNamed: () => session })
    const toolbar = toolbarPage()
    await expect(toolbarCall({ type: 'frame', sender: toolbar }, 'x', 'tabs.query')).rejects.toThrow(/not a registered handler/)
    await expect(call(frameEvent(fakePage(session)), A, 'press')).rejects.toThrow(/not a registered handler/)
    await expect(call(frameEvent(fakePage(session)), undefined, 'press')).rejects.toThrow(/refused/)
  })
})

describe('a service worker\'s own channels', () => {
  it('are attached once a worker, to extension workers only', () => {
    const session = fakeSession().session
    const ipcOf = (): any => ({ handle: vi.fn(), on: vi.fn() })
    const extension = { scope: address(A, ''), ipc: ipcOf(), isDestroyed: () => false }
    const site = { scope: 'https://a.example/', ipc: ipcOf(), isDestroyed: () => false }
    session.serviceWorkers.getWorkerFromVersionID = vi.fn((version: number) => [extension, site][version])
    createMessageRouter(session)
    for (const runningStatus of ['starting', 'running', 'starting']) session.serviceWorkers.emit('running-status-changed', { versionId: 0, runningStatus })
    session.serviceWorkers.emit('running-status-changed', { versionId: 1, runningStatus: 'starting' })
    session.serviceWorkers.emit('running-status-changed', { versionId: 9, runningStatus: 'starting' })
    expect(extension.ipc.handle).toHaveBeenCalledTimes(2)
    expect(extension.ipc.on).toHaveBeenCalledTimes(2)
    expect(site.ipc.handle).not.toHaveBeenCalled()
  })
})
