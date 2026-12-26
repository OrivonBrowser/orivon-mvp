import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { BaseWindow } from 'electron'
import type { ShellServices } from '../../shell/shell-services.js'
import type { SubsystemContext } from '../../registry.js'
import { openWebContent } from '../../startup/web-ready.js'
import { claimIpfsAndSwarm, releaseSchemes } from '../../../protocols/tests/package-schemes.test-helpers.js'

// Web pages may load: the web-ready tests are the ones that hold the gate shut.
openWebContent()

// extension-host.ts imports 'electron' and the seven virtual specifiers
// (electron-chrome-extensions-lib.d.ts's own header says why they exist)
// at module scope -- all mocked, same reasoning as
// extension-install-prompt.test.ts's own header. The mocked
// 'orivon:crx-extensions' class captures the Impl object the real library
// would otherwise have driven into `new ElectronChromeExtensions(...)`, so
// this suite can call createTab directly, the way the library would.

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

vi.mock('orivon:crx-extensions', () => ({
  ElectronChromeExtensions: class {
    static handleCRXProtocol = vi.fn()
    on = vi.fn()
    constructor (opts: any) { capturedOptions = opts }
  }
}))

vi.mock('orivon:crx-extensions-partition', () => ({
  setSessionPartitionResolver: vi.fn()
}))

vi.mock('orivon:crx-extensions-router', () => ({
  callingExtensionId: vi.fn(),
  setRemoteMessageSenderCheck: vi.fn(),
  setMessageSenderIdCheck: vi.fn(),
  setEventListenerFilter: vi.fn(),
  isSandboxPageUrl: vi.fn()
}))

vi.mock('orivon:crx-extensions-cookies', () => ({
  setCookieHostAccessCheck: vi.fn()
}))

vi.mock('orivon:crx-extensions-tabs', () => ({
  setUrlPatternMatcher: vi.fn(),
  setTabUrlAccessCheck: vi.fn(),
  setTabHostAccessCheck: vi.fn()
}))

vi.mock('orivon:crx-extensions-browser-action', () => ({
  setTabCaptureInvocationRecorder: vi.fn(),
  setPopupHost: vi.fn(),
  setOpenPopupAnchor: vi.fn()
}))

vi.mock('orivon:crx-extensions-tab-capture', () => ({
  setTabCaptureInvocationCheck: vi.fn(),
  setTabCaptureGrantRecorder: vi.fn(),
  setTabCaptureConsumedCheck: vi.fn(),
  setTabCaptureStateListener: vi.fn()
}))

const { createExtensionHost, attachExtensionShell, EXTENSIONS_LISTENER_ROOM } = await import('../extension-host.js')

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
