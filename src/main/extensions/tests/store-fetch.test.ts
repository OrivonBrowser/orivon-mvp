import { afterEach, describe, expect, it, vi } from 'vitest'

// The Chrome Web Store library's requests (update check, CRX download, icon read) use the fetch its host supplies.
const handlers = new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>()

vi.mock('electron', () => ({
  app: {},
  net: { fetch: vi.fn() },
  session: { defaultSession: {} },
  ipcMain: { handle: (channel: string, handler: (event: unknown, ...args: unknown[]) => Promise<unknown>) => { handlers.set(channel, handler) }, on: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn(() => ({})) },
  powerMonitor: {},
  webContents: {}
}))

const { setFetch } = await import('../../../../vendor/electron-chrome-web-store/src/browser/utils.js')
const { updateExtensions } = await import('../../../../vendor/electron-chrome-web-store/src/browser/updater.js')
const { downloadCrxBytes } = await import('../../../../vendor/electron-chrome-web-store/src/browser/installer.js')
const { registerWebStoreApi } = await import('../../../../vendor/electron-chrome-web-store/src/browser/api.js')

const ID = 'abcdefghijklmnopabcdefghijklmnop'
const supplied = vi.fn(async (_url: string, _init?: RequestInit) => new Response('', { status: 404 }))

afterEach(() => { setFetch(undefined); supplied.mockClear() })

describe('the fetch the store library is given', () => {
  it('carries the update check', async () => {
    setFetch(supplied)
    const extension = { id: ID, name: 'x', version: '1', manifest: { key: 'k', update_url: 'https://clients2.google.com/service/update2/crx' } }
    const session = { extensions: { getAllExtensions: () => [extension] } }
    await updateExtensions(session as never, () => {})
    expect(supplied.mock.calls.map((call) => call[0])).toEqual(['https://update.googleapis.com/service/update2/json'])
  })

  it('carries the CRX download', async () => {
    setFetch(supplied)
    await expect(downloadCrxBytes('https://store.example/x.crx')).rejects.toThrow('Failed to download extension')
    expect(supplied.mock.calls.map((call) => call[0])).toEqual(['https://store.example/x.crx'])
  })

  it('carries the icon read of a store page install', async () => {
    setFetch(supplied)
    const session = { extensions: { getAllExtensions: () => [] } }
    registerWebStoreApi({ session, installing: new Set(), minimumManifestVersion: 3 } as never)
    const frame: Record<string, unknown> = { origin: 'https://chromewebstore.google.com', isDestroyed: () => false }
    frame['top'] = frame
    const begin = handlers.get('chromeWebstore.beginInstall')
    await begin?.({ sender: { session }, senderFrame: frame }, { id: ID, manifest: '{"manifest_version":3}', iconUrl: 'https://store.example/icon.png' })
    expect(supplied.mock.calls.map((call) => call[0])).toContain('https://store.example/icon.png')
  })
})
