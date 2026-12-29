import { beforeEach, describe, expect, it, vi } from 'vitest'

// chrome.management.uninstall answers the store page, then tells it the extension is gone from a
// microtask. A store tab closed in between made that send throw outside any handler, and the main
// process exits on an uncaught exception (UPSTREAM.md, web-store patch 10).
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()
const uninstallExtension = vi.fn(async () => true)

vi.mock('electron', () => ({
  app: {},
  BrowserWindow: { fromWebContents: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn() },
  net: {},
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => { handlers.set(channel, handler) } }
}))
vi.mock('../../../../vendor/electron-chrome-web-store/src/browser/installer.js', () => ({
  installExtension: vi.fn(),
  uninstallExtension: (...args: unknown[]) => uninstallExtension(...(args as []))
}))

const { registerWebStoreApi } = await import('../../../../vendor/electron-chrome-web-store/src/browser/api.js')

const session = {}

function storeFrame (): unknown {
  const frame: Record<string, unknown> = { origin: 'https://chromewebstore.google.com', isDestroyed: () => false }
  frame['top'] = frame
  return frame
}

function eventFrom (sender: { isDestroyed: () => boolean, send: (...args: unknown[]) => void }): unknown {
  return { senderFrame: storeFrame(), sender: { session, ...sender } }
}

beforeEach(() => {
  uninstallExtension.mockClear()
  registerWebStoreApi({ session, installing: new Set(), minimumManifestVersion: 3 } as never)
})

const settle = async (): Promise<void> => await new Promise((resolve) => setTimeout(resolve, 5))

describe('chrome.management.uninstall', () => {
  it('tells a live store page the extension is gone', async () => {
    const send = vi.fn()
    await handlers.get('chrome.management.uninstall')!(eventFrom({ isDestroyed: () => false, send }), 'abc', {})
    await settle()
    expect(send).toHaveBeenCalledWith('chrome.management.onUninstalled', 'abc')
  })

  it('says nothing was removed when the person kept it', async () => {
    uninstallExtension.mockResolvedValueOnce(false)
    const send = vi.fn()
    await handlers.get('chrome.management.uninstall')!(eventFrom({ isDestroyed: () => false, send }), 'abc', {})
    await settle()
    expect(send).not.toHaveBeenCalled()
  })

  it('does not throw when the store tab was destroyed before the notice went out', async () => {
    const uncaught = vi.fn()
    process.on('uncaughtException', uncaught)
    const send = vi.fn(() => { throw new Error('Object has been destroyed') })
    await handlers.get('chrome.management.uninstall')!(eventFrom({ isDestroyed: () => true, send }), 'abc', {})
    await settle()
    process.off('uncaughtException', uncaught)
    expect(uncaught).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
  })
})

describe('chrome.webstorePrivate.beginInstall in a session that takes no install', () => {
  it('answers with the reason before anything is asked or downloaded', async () => {
    registerWebStoreApi({ session, installing: new Set(), minimumManifestVersion: 3, installRefusal: 'Open this page in an ordinary tab.' } as never)
    const answer = await handlers.get('chromeWebstore.beginInstall')!(eventFrom({ isDestroyed: () => false, send: vi.fn() }), { id: 'abc', manifest: '{}' })
    expect(answer).toEqual({ result: 'install_error', message: 'Open this page in an ordinary tab.' })
  })
})

describe('chrome.webstorePrivate.beginInstall pressed again', () => {
  it('asks once and refuses the presses that follow, until the first is answered', async () => {
    let answer: (value: unknown) => void = () => {}
    const beforeInstall = vi.fn(async () => await new Promise((resolve) => { answer = resolve }))
    Object.assign(session, { extensions: { getAllExtensions: () => [] } })
    registerWebStoreApi({ session, installing: new Set(), minimumManifestVersion: 3, beforeInstall } as never)
    const press = async (): Promise<unknown> => await handlers.get('chromeWebstore.beginInstall')!(
      eventFrom({ isDestroyed: () => false, send: vi.fn() }), { id: 'abc', manifest: '{"manifest_version":3}', iconUrl: 'data:image/png;base64,AA==' })
    vi.stubGlobal('fetch', async () => new Response(new Uint8Array([0])))

    const first = press()
    await settle()
    for (let i = 0; i < 2; i++) expect(await press()).toEqual({ result: 'install_in_progress' })
    expect(beforeInstall).toHaveBeenCalledOnce()

    answer({ action: 'deny' })
    expect(await first).toEqual({ result: 'user_cancelled' })
    vi.unstubAllGlobals()
  })
})
