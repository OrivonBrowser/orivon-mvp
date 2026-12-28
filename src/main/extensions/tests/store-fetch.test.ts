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

  async function beginWithIcon (iconUrl: string): Promise<unknown> {
    setFetch(supplied)
    const session = { extensions: { getAllExtensions: () => [] } }
    registerWebStoreApi({ session, installing: new Set(), minimumManifestVersion: 3 } as never)
    const frame: Record<string, unknown> = { origin: 'https://chromewebstore.google.com', isDestroyed: () => false }
    frame['top'] = frame
    const begin = handlers.get('chromeWebstore.beginInstall')
    return await begin?.({ sender: { session }, senderFrame: frame }, { id: ID, manifest: '{"manifest_version":3}', iconUrl })
  }

  it('carries the icon read of a store page install, following no redirect', async () => {
    await beginWithIcon('https://lh3.googleusercontent.com/icon=s128')
    expect(supplied).toHaveBeenCalledWith('https://lh3.googleusercontent.com/icon=s128', { redirect: 'error' })
  })

  it.each([
    'https://store.example/icon.png',
    'https://googleusercontent.com.example/icon.png',
    'http://lh3.googleusercontent.com/icon.png',
    'http://127.0.0.1:8080/icon.png',
    'file:///etc/hostname'
  ])('asks nothing for an icon outside the store\'s own hosts: %s', async (iconUrl) => {
    expect(await beginWithIcon(iconUrl)).toEqual({ result: 'invalid_icon_url' })
    expect(supplied).not.toHaveBeenCalled()
  })
})
