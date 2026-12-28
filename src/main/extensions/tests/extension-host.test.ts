import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import type { ShellServices } from '../../shell/shell-services.js'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// Web pages may load: the web-ready tests are the ones that hold the gate shut.
openWebContent()

// extension-host.ts imports 'electron' and the extension platform at module
// scope -- both mocked, same reasoning as extension-install-prompt.test.ts's
// own header. The mocked platform class captures the options the real one
// would have been built with, so this suite can call createTab directly, the
// way the platform would.

let capturedOptions: any

const getExtension = vi.fn<(id: string) => unknown>()
const setMaxListeners = vi.fn()
let maxListeners = 10

vi.mock('electron', () => ({
  app: { on: vi.fn() },
  ipcMain: { on: vi.fn() },
  session: {
    defaultSession: {
      extensions: { getExtension, addListener: vi.fn(), setMaxListeners, getMaxListeners: () => maxListeners },
      serviceWorkers: { on: vi.fn() },
      webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn(), onHeadersReceived: vi.fn() }
    },
    fromPartition: vi.fn()
  }
}))

vi.mock('../../extension-platform/platform.js', () => ({
  ExtensionPlatform: class {
    static serveIcons = vi.fn()
    onPopupCreated = vi.fn()
    constructor (opts: any) { capturedOptions = opts }
  }
}))
vi.mock('../../extension-platform/calling-extension.js', () => ({ callingExtensionId: vi.fn() }))
vi.mock('../../extension-platform/sandbox-pages.js', () => ({ isSandboxPageUrl: vi.fn() }))

const { createExtensionHost, attachExtensionShell, EXTENSIONS_LISTENER_ROOM, EXTENSIONS_DEFAULT_PARTITION } = await import('../extension-host.js')
const { extensionPolicy, resetExtensionPolicy } = await import('../../extension-platform/policy.js')
const { session: mockedSession } = await import('electron')

const AN_EXTENSION_ID = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

function buildShell (): { services: ShellServices, openTrusted: ReturnType<typeof vi.fn> } {
  const openTrusted = vi.fn((target?: string) => target === undefined ? undefined : ['tab-id', { on: vi.fn() }])
  const win = { id: 1 } as unknown as BaseWindow
  const shellWindow = { window: win, tabs: { openTrusted } }
  const services = {
    windows: {
      all: () => [shellWindow],
      focused: () => shellWindow
    },
    tabLifecycle: { subscribe: vi.fn() },
    settings: { onChange: vi.fn() }
  } as unknown as ShellServices
  return { services, openTrusted }
}

describe('extension-host: the session\'s extensions emitter', () => {
  it('has room for every subsystem\'s extension-unloaded listener before the first one attaches', () => {
    setMaxListeners.mockReset()
    maxListeners = 10
    createExtensionHost('preload.js')
    expect(setMaxListeners).toHaveBeenCalledWith(EXTENSIONS_LISTENER_ROOM)
    expect(EXTENSIONS_LISTENER_ROOM).toBeGreaterThan(16)
  })

  it('never lowers a ceiling someone raised higher', () => {
    setMaxListeners.mockReset()
    maxListeners = 100
    createExtensionHost('preload.js')
    expect(setMaxListeners).toHaveBeenCalledWith(100)
    maxListeners = 10
  })
})

describe('extension-host: createTab', () => {
  // An `ipfs://` target is served while the IPFS package's claim is in the address table.
  beforeEach(() => {
    capturedOptions = undefined
    getExtension.mockReset()
    claimIpfsAndSwarm()
  })
  afterEach(() => { releaseSchemes() })

  it('refuses a chrome-extension URL whose id Electron reports as null (getExtension answers null, not undefined, for an unloaded id)', async () => {
    getExtension.mockReturnValue(null)
    createExtensionHost('preload.js')
    const { services, openTrusted } = buildShell()
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    await expect(capturedOptions.createTab({ windowId: 1, url: `chrome-extension://${AN_EXTENSION_ID}/page.html` }))
      .rejects.toThrow(/refused to open/)
    expect(openTrusted).not.toHaveBeenCalled()
  })

  it('refuses a chrome-extension URL whose id Electron reports as undefined', async () => {
    getExtension.mockReturnValue(undefined)
    createExtensionHost('preload.js')
    const { services, openTrusted } = buildShell()
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    await expect(capturedOptions.createTab({ windowId: 1, url: `chrome-extension://${AN_EXTENSION_ID}/page.html` }))
      .rejects.toThrow(/refused to open/)
    expect(openTrusted).not.toHaveBeenCalled()
  })

  it('allows a chrome-extension URL naming an extension Electron reports as loaded', async () => {
    getExtension.mockReturnValue({ id: AN_EXTENSION_ID })
    createExtensionHost('preload.js')
    const { services, openTrusted } = buildShell()
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    const url = `chrome-extension://${AN_EXTENSION_ID}/page.html`
    await capturedOptions.createTab({ windowId: 1, url })
    expect(openTrusted).toHaveBeenCalledWith(url)
  })

  it('opens the normalised served URL for an ipfs:// target, not the raw ipfs: string', async () => {
    createExtensionHost('preload.js')
    const { services, openTrusted } = buildShell()
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    await capturedOptions.createTab({ windowId: 1, url: 'ipfs://examplecid/index.html' })
    expect(openTrusted).toHaveBeenCalledTimes(1)
    const opened = openTrusted.mock.calls[0]?.[0]
    expect(opened).not.toBe('ipfs://examplecid/index.html')
    expect(opened).toMatch(/^https:\/\/ipfs\.orivon\//)
  })

  it('opens the trimmed URL when details.url carries surrounding whitespace', async () => {
    createExtensionHost('preload.js')
    const { services, openTrusted } = buildShell()
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    await capturedOptions.createTab({ windowId: 1, url: '  https://example.com/page  ' })
    expect(openTrusted).toHaveBeenCalledWith('https://example.com/page')
  })
})

describe('extension-host: what it answers the platform', () => {
  beforeEach(() => { resetExtensionPolicy() })

  it('refuses the toolbar until a shell is attached, then admits a window\'s chrome view alone', async () => {
    // A fresh copy of the module, with no shell attached by an earlier test.
    vi.resetModules()
    const { createExtensionHost, attachExtensionShell } = await import('../extension-host.js')
    const { extensionPolicy } = await import('../../extension-platform/policy.js')
    createExtensionHost('preload.js')
    const chrome = {} as never
    expect(extensionPolicy().isToolbar(chrome)).toBe(false)
    const { services } = buildShell()
    const win = services.windows.all()[0] as unknown as { chrome: unknown }
    win.chrome = { webContents: chrome }
    attachExtensionShell({} as unknown as SubsystemContext, services, {} as any)
    expect(extensionPolicy().isToolbar(chrome)).toBe(true)
    expect(extensionPolicy().isToolbar({} as never)).toBe(false)
  })

  it('names the default session for the toolbar\'s partition token, and refuses a sender that does not match the claimed id', () => {
    createExtensionHost('preload.js')
    expect(extensionPolicy().sessionNamed(EXTENSIONS_DEFAULT_PARTITION)).toBe(mockedSession.defaultSession)
    const page = { type: 'frame', senderFrame: { url: `chrome-extension://${AN_EXTENSION_ID}/p.html` } } as const
    expect(extensionPolicy().senderIs(page, AN_EXTENSION_ID)).toBe(true)
    expect(extensionPolicy().senderIs(page, 'b'.repeat(32))).toBe(false)
    expect(extensionPolicy().senderIs(page, undefined)).toBe(false)
  })

  it('hands the host callbacks and whether a tracked tab is in front to the platform', () => {
    createExtensionHost('preload.js')
    expect(typeof capturedOptions.createTab).toBe('function')
    expect(typeof capturedOptions.frontTracked).toBe('function')
    expect(capturedOptions.preloadPath).toBe('preload.js')
    expect(capturedOptions.session).toBe(mockedSession.defaultSession)
  })
})
