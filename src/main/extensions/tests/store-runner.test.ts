import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallContext, InstallOutcome } from '../install-runner.js'
import type { InstalledExtension } from '../registry.js'

const netFetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response('ok'))

// store-runner.ts imports 'electron' at module scope through the vendored
// electron-chrome-web-store package it wires in (this file's own header) --
// mocked the same way extension-install-prompt.test.ts's own header does,
// even though this suite never calls startWebStore itself: importing
// store-runner.ts still runs that whole import chain.
vi.mock('electron', () => ({
  app: {},
  net: { fetch: (url: string, init?: RequestInit) => netFetch(url, init) },
  session: { defaultSession: {}, fromPartition: vi.fn() },
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  BrowserWindow: { fromWebContents: vi.fn() },
  nativeImage: { createFromBuffer: vi.fn() },
  powerMonitor: {},
  webContents: { fromFrame: (frame: { tab?: object }) => frame.tab }
}))

const setFetch = vi.fn<(next: (url: string, init?: RequestInit) => Promise<Response>) => void>()
vi.mock('../../../../vendor/electron-chrome-web-store/src/browser/utils.js', () => ({ setFetch }))

const installFromStoreCrx = vi.fn<(...args: any[]) => Promise<InstallOutcome>>()
const uninstallMock = vi.fn()

vi.mock('../install-store-runner.js', () => ({
  installFromStoreCrx: (...args: any[]) => installFromStoreCrx(...args),
  installFromStore: vi.fn(),
  updateFromStore: vi.fn()
}))

vi.mock('../install-lifecycle.js', () => ({
  uninstall: (...args: any[]) => uninstallMock(...args)
}))

const readRegistry = vi.fn<(...args: any[]) => readonly InstalledExtension[]>()

vi.mock('../registry-runner.js', () => ({
  readRegistry: (...args: any[]) => readRegistry(...args),
  patchStoreUpdater: vi.fn()
}))

const installChromeWebStore = vi.fn(async (_options: Record<string, any>) => {})

vi.mock('../../../../vendor/electron-chrome-web-store/src/browser/index.js', () => ({
  installChromeWebStore: (options: Record<string, any>) => installChromeWebStore(options),
  updateExtensions: vi.fn()
}))

const { buildWebStoreHost, fitStoreSession, recordUpdateCheck, startWebStore } = await import('../store-runner.js')
const { patchStoreUpdater } = await import('../registry-runner.js')
const { setOwnRequests } = await import('../../route/own-requests.js')

const STORE_ENTRY: InstalledExtension = {
  id: 'abcdefghijklmnopabcdefghijklmnop',
  name: 'Fixture',
  version: '1.0.0',
  enabled: true,
  installedAt: 0,
  updatedAt: 0,
  source: { kind: 'store', storeId: 'abcdefghijklmnopabcdefghijklmnop' },
  updater: { kind: 'store' },
  path: '/userData/extensions/abcdefghijklmnopabcdefghijklmnop/1.0.0',
  stripped: { permissions: [], optionalPermissions: [], declarativeNetRequest: undefined }
}

function ctxWith (prompt: InstallContext['prompt'] = async () => true): InstallContext {
  return { userDataPath: '/userData', session: {} as InstallContext['session'], prompt }
}

beforeEach(() => {
  readRegistry.mockReset()
  installFromStoreCrx.mockReset()
  uninstallMock.mockReset()
})

describe('buildWebStoreHost().installCrx', () => {
  it('throws the refusal reason when installFromStoreCrx refuses the install', async () => {
    readRegistry.mockReturnValueOnce([])
    installFromStoreCrx.mockResolvedValueOnce({ installed: false, reason: 'needs your approval: more host permissions' })
    const host = buildWebStoreHost(ctxWith())
    await expect(host.installCrx(Buffer.from('crx'), 'some-id', undefined, undefined))
      .rejects.toThrow('needs your approval: more host permissions')
  })

  it('resolves normally when the install succeeds', async () => {
    readRegistry.mockReturnValueOnce([])
    installFromStoreCrx.mockResolvedValueOnce({ installed: true, entry: STORE_ENTRY })
    const host = buildWebStoreHost(ctxWith())
    await expect(host.installCrx(Buffer.from('crx'), 'some-id', undefined, undefined)).resolves.toBeUndefined()
  })

  it('refuses without calling installFromStoreCrx when the id already names a non-store entry', async () => {
    const fileEntry: InstalledExtension = {
      ...STORE_ENTRY,
      source: { kind: 'file', fileName: '/home/person/downloaded-from-store.crx' },
      updater: { kind: 'none', reason: 'installed from a local file' }
    }
    readRegistry.mockReturnValueOnce([fileEntry])
    const host = buildWebStoreHost(ctxWith())
    await expect(host.installCrx(Buffer.from('crx'), fileEntry.id, undefined, undefined)).rejects.toThrow(/not managed by the Chrome Web Store/)
    expect(installFromStoreCrx).not.toHaveBeenCalled()
  })

  it('proceeds when the id already names a store-managed entry (an ordinary update)', async () => {
    readRegistry.mockReturnValueOnce([STORE_ENTRY])
    installFromStoreCrx.mockResolvedValueOnce({ installed: true, entry: STORE_ENTRY })
    const host = buildWebStoreHost(ctxWith())
    await expect(host.installCrx(Buffer.from('crx'), STORE_ENTRY.id, undefined, undefined)).resolves.toBeUndefined()
    expect(installFromStoreCrx).toHaveBeenCalled()
  })
})

describe('buildWebStoreHost().uninstall', () => {
  it('does nothing, and never prompts, for an entry that is not source.kind store', async () => {
    const fileEntry: InstalledExtension = {
      ...STORE_ENTRY,
      source: { kind: 'unpacked', from: '/home/person/my-extension' },
      updater: { kind: 'none', reason: 'unpacked extensions have no update mechanism' }
    }
    readRegistry.mockReturnValueOnce([fileEntry])
    let promptCalled = false
    const host = buildWebStoreHost(ctxWith(async () => { promptCalled = true; return true }))
    await host.uninstall(fileEntry.id)
    expect(promptCalled).toBe(false)
    expect(uninstallMock).not.toHaveBeenCalled()
  })

  it('does nothing for an id the registry does not know', async () => {
    readRegistry.mockReturnValueOnce([])
    const host = buildWebStoreHost(ctxWith())
    await host.uninstall('unknown-id')
    expect(uninstallMock).not.toHaveBeenCalled()
  })

  it('asks for confirmation before removing a store entry, and skips the removal when declined', async () => {
    readRegistry.mockReturnValueOnce([STORE_ENTRY])
    const host = buildWebStoreHost(ctxWith(async () => false))
    expect(await host.uninstall(STORE_ENTRY.id)).toBe(false)
    expect(uninstallMock).not.toHaveBeenCalled()
  })

  it('removes a store entry once the person confirms', async () => {
    readRegistry.mockReturnValueOnce([STORE_ENTRY])
    let seenMessage: string | undefined
    let seenAccept: string | undefined
    const host = buildWebStoreHost(ctxWith(async (description) => { seenMessage = description.message; seenAccept = description.accept; return true }))
    expect(await host.uninstall(STORE_ENTRY.id)).toBe(true)
    expect(seenMessage).toBe(`Remove ${STORE_ENTRY.name}?`)
    expect(seenAccept).toBe('Remove')
    expect(uninstallMock).toHaveBeenCalledWith(expect.anything(), STORE_ENTRY.id)
  })
})

describe('buildWebStoreHost().crxUrl', () => {
  it('is undefined outside a test-seam build, so the library keeps the store\'s own download URL', () => {
    expect(buildWebStoreHost(ctxWith()).crxUrl?.(STORE_ENTRY.id)).toBeUndefined()
  })
})

describe('startWebStore', () => {
  beforeEach(() => { installChromeWebStore.mockClear() })

  it('starts the store with updates and the install question in an ordinary runtime', async () => {
    const prompt = vi.fn(async () => true)
    await startWebStore({ ...ctxWith(prompt), privateSession: false }, '/preload.js')
    const options = installChromeWebStore.mock.calls[0]![0]
    expect(options['autoUpdate']).toBe(true)
    expect(options['allowlist']).toBeUndefined()
    expect(options['preloadPath']).toBe('/preload.js')
  })

  it('names the extension id in the install question, the one thing a store page cannot dress up', async () => {
    const prompt = vi.fn<InstallContext['prompt']>(async () => false)
    await startWebStore({ ...ctxWith(prompt), privateSession: false }, '/preload.js')
    const options = installChromeWebStore.mock.lastCall?.[0] as Record<string, any>
    const id = 'abcdefghijklmnopabcdefghijklmnop'
    await options['beforeInstall']({ id, manifest: { manifest_version: 3, name: 'Fixture', version: '1.0', permissions: ['tabs'] }, localizedName: 'Fixture', frame: {} })
    expect(prompt.mock.calls[0]?.[0].detail).toBe(`Extension ID ${id}`)
  })

  it('in a private runtime keeps the page APIs, runs no updater and denies every install with no question', async () => {
    const prompt = vi.fn(async () => true)
    await startWebStore({ ...ctxWith(prompt), privateSession: true }, '/preload.js')
    const options = installChromeWebStore.mock.calls[0]![0]
    expect(options['autoUpdate']).toBe(false)
    // An empty allowlist answers every status and install "blocked_by_policy" before the library fetches the page's icon.
    expect(options['allowlist']).toEqual([])
    const manifest = { name: 'x', version: '1', manifest_version: 3 }
    await expect(options['beforeInstall']({ manifest, frame: {} })).resolves.toEqual({ action: 'deny' })
    expect(prompt).not.toHaveBeenCalled()
  })
})

describe('startWebStore: the question before a store install', () => {
  const MANIFEST = { name: 'Blocker', version: '1.0.0', manifest_version: 3, host_permissions: ['<all_urls>'], orivon: { codes: ['ETH_NET_0_1_READONLY'] } }

  async function begin (ctx: InstallContext): Promise<(details: Record<string, unknown>) => Promise<{ action: string }>> {
    installChromeWebStore.mockClear()
    await startWebStore({ ...ctx, privateSession: false }, '/preload.js')
    return installChromeWebStore.mock.calls[0]![0]['beforeInstall'] as (details: Record<string, unknown>) => Promise<{ action: string }>
  }

  it('asks the same question as every other install: the all-sites row, the rows it uses from the browser, not judged', async () => {
    const prompt = vi.fn(async () => true)
    const rowsFor = vi.fn(() => [{ code: 'ETH_NET_0_1_READONLY', words: 'Ethereum network (read)', detail: 'Answered by Helios (verified)', risk: 2 }])
    const before = await begin({ ...ctxWith(prompt), codeGrants: { rowsFor, record: vi.fn(), forget: vi.fn(), forgetKept: async () => {} } })
    const tab = {}
    await expect(before({ manifest: MANIFEST, localizedName: 'Blocker', frame: { tab } })).resolves.toEqual({ action: 'allow' })
    const [description, where] = prompt.mock.calls[0] as unknown as [{ title: string, warning: boolean, rows: { reach: string, uses: unknown[], score: string } }, { contents: object }]
    expect(rowsFor).toHaveBeenCalledWith(['ETH_NET_0_1_READONLY'])
    expect(description).toMatchObject({ title: 'Add \u201cBlocker\u201d to Orivon?', warning: true, rows: { reach: 'all-sites', score: 'Web3 Score: not judged' } })
    expect(description.rows.uses).toHaveLength(1)
    expect(where.contents).toBe(tab)
  })

  it('denies when the person says no, and when the manifest cannot be read', async () => {
    const before = await begin(ctxWith(async () => false))
    await expect(before({ manifest: MANIFEST, localizedName: 'Blocker', frame: {} })).resolves.toEqual({ action: 'deny' })
    await expect(before({ manifest: { name: 'x' }, localizedName: 'x', frame: {} })).resolves.toEqual({ action: 'deny' })
  })

  it('names the extension by the store page\'s own name when its manifest holds only a message reference', async () => {
    const prompt = vi.fn(async () => true)
    const before = await begin(ctxWith(prompt))
    await before({ manifest: { ...MANIFEST, name: '__MSG_extName__' }, localizedName: 'uBlock Origin Lite', frame: {} })
    expect((prompt.mock.calls[0] as unknown as [{ title: string }])[0].title).toBe('Add \u201cuBlock Origin Lite\u201d to Orivon?')
    await before({ manifest: MANIFEST, localizedName: 'Something the page says', frame: {} })
    expect((prompt.mock.calls[1] as unknown as [{ title: string }])[0].title).toBe('Add \u201cBlocker\u201d to Orivon?')
  })

  it('holds the download to the name the question showed, when the manifest it was asked from has only a message reference', async () => {
    const before = await begin(ctxWith(async () => true))
    const { host } = installChromeWebStore.mock.calls[0]![0] as { host: ReturnType<typeof buildWebStoreHost> }
    const id = 'abcdefghijklmnopabcdefghijklmnop'
    readRegistry.mockReturnValue([])
    installFromStoreCrx.mockResolvedValue({ installed: false, reason: 'stop here' })
    const asked = async (manifest: object): Promise<unknown> => {
      await before({ id, manifest, localizedName: 'uBlock Origin Lite', frame: {} })
      await expect(host.installCrx(Buffer.alloc(0), id, '{}')).rejects.toThrow('stop here')
      return installFromStoreCrx.mock.lastCall?.[4]
    }
    expect(await asked({ ...MANIFEST, name: '__MSG_extName__' })).toEqual({ skipPrompt: true, shownName: 'uBlock Origin Lite' })
    expect(await asked(MANIFEST)).toEqual({ skipPrompt: true })
  })
})

describe('the fetch startWebStore gives the library', () => {
  it('takes the route of Orivon\'s own requests, without cookies, for web addresses only', async () => {
    const tunnel = vi.fn(async () => new Response('tunnelled'))
    await startWebStore({ ...ctxWith(), privateSession: false }, '/preload.js')
    const supplied = setFetch.mock.calls.at(-1)![0]

    await supplied('https://update.example/x')
    expect(netFetch).toHaveBeenLastCalledWith('https://update.example/x', { credentials: 'omit' })
    await expect(supplied('file:///etc/hostname')).rejects.toThrow('web addresses only')
    // An icon handed over as the picture itself: read, and asked of nobody.
    await expect((await supplied('data:text/plain;base64,aWNvbg==')).text()).resolves.toBe('icon')
    expect(netFetch).toHaveBeenCalledTimes(1)

    setOwnRequests({ everywhere: () => true, isRouted: () => true, tunnel, direct: tunnel, directSession: () => ({}) })
    try {
      await expect((await supplied('https://update.example/y')).text()).resolves.toBe('tunnelled')
      expect(netFetch).toHaveBeenCalledTimes(1)
    } finally {
      setOwnRequests(undefined)
    }
  })
})

describe('recordUpdateCheck', () => {
  const check = { extensionId: STORE_ENTRY.id, checkedAt: 7 }

  it('notes the outcome on the entry', () => {
    vi.mocked(patchStoreUpdater).mockResolvedValueOnce(undefined)
    recordUpdateCheck('/userData', { ...check, to: '2.0.0' } as Parameters<typeof recordUpdateCheck>[1])
    expect(patchStoreUpdater).toHaveBeenCalledWith('/userData', STORE_ENTRY.id, { lastCheckedAt: 7, lastResult: 'update to 2.0.0 available' })
  })

  it('logs a failed registry write instead of leaving the rejection unhandled', async () => {
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.mocked(patchStoreUpdater).mockRejectedValueOnce(new Error('EROFS'))
    recordUpdateCheck('/userData', check as Parameters<typeof recordUpdateCheck>[1])
    await new Promise((resolve) => setTimeout(resolve, 10))
    process.off('unhandledRejection', unhandled)
    expect(unhandled).not.toHaveBeenCalled()
    expect(log).toHaveBeenCalled()
    log.mockRestore()
  })
})

describe('fitStoreSession', () => {
  it('gives the store page of another session the overrides, with every install refused in words', async () => {
    installChromeWebStore.mockClear()
    const other = {}
    const ctx = ctxWith()
    await fitStoreSession(ctx, other as never, '/preload/web-store.js')
    const options = installChromeWebStore.mock.calls[0]?.[0] as Record<string, any>
    expect(options).toMatchObject({ session: other, preloadPath: '/preload/web-store.js', loadExtensions: false, autoUpdate: false })
    expect(options['installRefusal']).toContain('ordinary tab')
    await expect(options['beforeInstall']({})).resolves.toEqual({ action: 'deny' })
    await expect(options['host'].installCrx(Buffer.alloc(0), 'a'.repeat(32), undefined)).rejects.toThrow()
  })
})
