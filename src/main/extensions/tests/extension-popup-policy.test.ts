// The popup closes when the tab under it goes to another document, one turn after Electron says so.
import { EventEmitter } from 'node:events'
import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { on: () => {} } }))
vi.mock('../extension-opened-pages.js', () => ({ openExtensionTab: () => {} }))
vi.mock('../side-panel-pages.js', () => ({ sidePanelWindowOf: () => undefined }))
vi.mock('../profile-registry.js', () => ({ extensionPagePartition: () => undefined }))

const { installPopupPolicy } = await import('../extension-popup-policy.js')

const turn = async (): Promise<void> => { await new Promise((resolve) => setImmediate(resolve)) }

function opened () {
  const tab = new EventEmitter()
  const window = {}
  let created: (popup: never) => void = () => {}
  const platform = { onPopupCreated: (listener: typeof created) => { created = listener } }
  const services = { windows: { all: () => [{ window, tabs: { activeWebContents: () => tab } }] } }
  installPopupPolicy(platform as never, { services: () => services as never, isLoaded: () => true })
  const closed: Array<() => void> = []
  let destroyed = false
  const destroy = vi.fn(() => { destroyed = true; for (const listener of closed) listener() })
  const contents = Object.assign(new EventEmitter(), { setWindowOpenHandler: () => {} })
  created({ parent: window, webContents: contents, isDestroyed: () => destroyed, destroy, onClosed: (listener: () => void) => { closed.push(listener) } } as never)
  return { tab, destroy }
}

describe('the tab under a popup', () => {
  it('closes it a turn after it starts to navigate, once', async () => {
    const { tab, destroy } = opened()
    tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    expect(destroy).not.toHaveBeenCalled()
    await turn()
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(tab.listenerCount('did-start-navigation')).toBe(0)
  })

  it('leaves it open for a frame or a move inside the document', async () => {
    const { tab, destroy } = opened()
    tab.emit('did-start-navigation', { isMainFrame: false, isSameDocument: false })
    tab.emit('did-start-navigation', { isMainFrame: true, isSameDocument: true })
    await turn()
    expect(destroy).not.toHaveBeenCalled()
  })
})
