import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import type { Session } from 'electron'

// A page's listeners belong to the document that added them: a tab that goes on to show another extension's page keeps none.
vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() }
}))

const { ExtensionRouter } = await import('../../../../vendor/electron-chrome-extensions/src/browser/router.js')

const A = 'a'.repeat(32)
const B = 'b'.repeat(32)
const page = (id: string): string => `chrome-extension://${id}/page.html`

function fakeHost (url: string): any {
  const host = Object.assign(new EventEmitter(), {
    id: 1,
    url,
    isDestroyed: () => false,
    mainFrame: { get url (): string { return host.url } },
    getURL: () => host.url,
    send: vi.fn()
  })
  return host
}

function setup (): any {
  const session = {
    extensions: { on: vi.fn(), getExtension: vi.fn((id: string) => ({ id, manifest: {} })) },
    serviceWorkers: { on: vi.fn() }
  } as unknown as Session
  return new ExtensionRouter(session)
}

describe('extension event listeners and the document that added them', () => {
  it('sends nothing to a page of another extension, or of a website, that replaced the one listening', () => {
    for (const next of [page(B), 'https://a.example/']) {
      const router = setup()
      const host = fakeHost(page(A))
      router.addListener({ type: 'frame', host, extensionId: A }, A, 'tabs.onUpdated')
      host.url = next
      router.broadcastEvent('tabs.onUpdated', 1)
      expect(host.send).not.toHaveBeenCalled()
    }
  })

  it('forgets the listeners of the extension a page stopped showing, and keeps those of the one it shows', () => {
    const router = setup()
    const host = fakeHost(page(A))
    router.addListener({ type: 'frame', host, extensionId: A }, A, 'tabs.onUpdated')
    host.url = page(B)
    router.addListener({ type: 'frame', host, extensionId: B }, B, 'tabs.onUpdated')
    host.emit('did-navigate', {}, page(B))
    expect((router as any).listeners.get('tabs.onUpdated').map((listener: { extensionId: string }) => listener.extensionId)).toEqual([B])
    router.broadcastEvent('tabs.onUpdated', 1)
    expect(host.send).toHaveBeenCalledTimes(1)

    host.emit('render-process-gone')
    expect((router as any).listeners.has('tabs.onUpdated')).toBe(false)
  })

  it('goes on to the other listeners when the renderer of one is gone', () => {
    const router = setup()
    const gone = fakeHost(page(A))
    Object.defineProperty(gone, 'mainFrame', { value: { get url (): string { throw new Error('Render frame was disposed') } } })
    const live = Object.assign(fakeHost(page(A)), { id: 2 })
    router.addListener({ type: 'frame', host: gone, extensionId: A }, A, 'tabs.onUpdated')
    router.addListener({ type: 'frame', host: live, extensionId: A }, A, 'tabs.onUpdated')
    router.broadcastEvent('tabs.onUpdated', 1)
    expect(gone.send).not.toHaveBeenCalled()
    expect(live.send).toHaveBeenCalledTimes(1)
  })

  it('keeps delivering to another page of the same extension', () => {
    const router = setup()
    const host = fakeHost(page(A))
    router.addListener({ type: 'frame', host, extensionId: A }, A, 'tabs.onUpdated')
    host.url = `chrome-extension://${A}/other.html`
    host.emit('did-navigate', {}, host.url)
    router.broadcastEvent('tabs.onUpdated', 1)
    expect(host.send).toHaveBeenCalledTimes(1)
  })
})
