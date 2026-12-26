import { describe, expect, it, vi } from 'vitest'
import type { SiteInfoController } from '../site-info-controller.js'
import type { SiteInfo } from '../site-info.js'
import type { SitePermissionsAccess } from '../../site-settings/site-permissions-view.js'

// The site-info popup's own channel -- get/trust/data/apply/
// revokePickedPath/clearBrowserData/reload/openSiteSettings, and the sender-
// identity check every command here gets (mirrors networks-ipc.ts's own
// isFromPermissionsPanel, against this popup's webContents instead).
// site-info-controller.test.ts already proves turnOn/turnOff reach a real
// broker; this file proves the IPC layer on top routes to the ORIGIN it
// was constructed with, never one a command payload could name, and
// refuses an impostor sender.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

vi.mock('../site-data-runner.js', () => ({
  orivonStorageFor: vi.fn(async () => ({ filesBytes: 10, filesQuotaBytes: 20, codeBytes: 30, codeVersion: '1.0.0' })),
  browserStorageEstimateFor: vi.fn(async () => ({ usageBytes: 100, quotaBytes: 200 }))
}))

const { registerSiteInfoIpc } = await import('../site-info-ipc.js')
const { SITE_INFO_COMMAND_CHANNEL } = await import('../../channels.js')
const { LOAD_ORDER_PLACE } = await import('../../../protocols/resolution/load-order.js')

const POPUP_URL = 'app://orivon/site-info/index.html'
const SITE_INFO_FRAME = { url: POPUP_URL }
// The handler is registered on the popup's own webContents.
const siteInfoWebContents = { mainFrame: SITE_INFO_FRAME, ipc: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } } } as unknown as import('electron').WebContents
const OTHER_FRAME = { url: POPUP_URL }
const OTHER_FRAME_URL = { url: 'https://evil.test/' }
const ORIGIN = 'https://app.example'

const COOKIES = [
  { name: 'sid', domain: '.app.example', path: '/', secure: true, httpOnly: true, value: 'secret-1' },
  { name: 'theme', domain: 'app.example', path: '/', value: 'secret-2' },
  { name: 'other', domain: '.other.example', path: '/', value: 'secret-3' }
]

function tabWithCookies (url = `${ORIGIN}/`): { tab: import('electron').WebContents, remove: ReturnType<typeof vi.fn>, flushStore: ReturnType<typeof vi.fn> } {
  const remove = vi.fn(async () => {})
  const flushStore = vi.fn(async () => {})
  const tab = { getURL: () => url, session: { cookies: { get: async () => COOKIES, remove, flushStore }, clearData: vi.fn(async () => {}) } } as unknown as import('electron').WebContents
  return { tab, remove, flushStore }
}

const EMPTY_INFO: SiteInfo = { origin: ORIGIN, displayOrigin: ORIGIN, claimedName: undefined, homeDomain: undefined, update: undefined, asked: false, capabilityRows: [], pickedPathRows: [], consentGranularity: 'all-or-nothing', extensionsOnSite: [], uses: [], chosen: [] }

function fakeController (overrides: Partial<SiteInfoController> = {}): SiteInfoController {
  return {
    tunnelPageOf: vi.fn(() => undefined),
    siteSummaryFor: vi.fn(async () => ({ asked: false, warning: false, missing: false })),
    addIntegration: vi.fn(async () => ({ outcome: 'installed' as const })),
    integrationPathFor: vi.fn((origin: string, id: string) => `/integrations/entry/${encodeURIComponent(`${origin}#${id}`)}`),
    siteInfoFor: vi.fn(async () => EMPTY_INFO),
    inSession: vi.fn((info: SiteInfo) => info),
    withBrowserTunnel: vi.fn((info: SiteInfo) => info),
    siteTrustFor: vi.fn(async () => null),
    servedUnprotectedFor: vi.fn(async () => false),
    storageDeclarationFor: vi.fn(async () => null),
    tabInfoFor: vi.fn(async () => undefined),
    setTabTunnel: vi.fn(async () => false),
    setSiteAlways: vi.fn(async () => false),
    tabShownOrigin: vi.fn(() => ''),
    setBrowserTunnel: vi.fn(() => true),
    setNodesTunnel: vi.fn(() => true),
    setTunnel: vi.fn(async () => true),
    setProxyAddress: vi.fn(() => 'ok' as const),
    testTunnel: vi.fn(async () => null),
    turnOn: vi.fn(async () => 'ok' as const),
    turnOff: vi.fn(async () => {}),
    revokePickedPath: vi.fn(async () => {}),
    forgetWebReads: vi.fn(),
    deleteLocalFileData: vi.fn(async () => false),
    applyUpdate: vi.fn(async () => ({ ok: true as const })),
    reviewPermissions: vi.fn(async () => true),
    setLoadFrom: vi.fn(() => true),
    setCrossCheck: vi.fn(() => true),
    afterLoadChoice: vi.fn(async () => {}),
    usesFor: vi.fn(() => []),
    useFigures: vi.fn(() => undefined),
    useSwitch: vi.fn(() => 'ok' as const),
    useBudget: vi.fn(() => 'ok' as const),
    revokeAccountSpecific: vi.fn(() => true),
    chooseAddress: vi.fn(async () => 'ok' as const),
    ...overrides
  }
}

function dispatch (command: unknown, senderFrame: unknown = SITE_INFO_FRAME): unknown {
  const fn = handlers.get(SITE_INFO_COMMAND_CHANNEL)
  if (fn === undefined) throw new Error('registerSiteInfoIpc did not register a handler')
  return fn({ senderFrame }, command)
}

function register (
  controller: SiteInfoController,
  overrides: Partial<{ activeWebContents: () => import('electron').WebContents | undefined, reloadActiveTab: () => void, openSiteSettings: () => void, openExtensions: () => void }> = {}
): { reloadActiveTab: ReturnType<typeof vi.fn>, openSiteSettings: ReturnType<typeof vi.fn>, openExtensions: ReturnType<typeof vi.fn> } {
  const reloadActiveTab = vi.fn()
  const openSiteSettings = vi.fn()
  const openExtensions = vi.fn()
  registerSiteInfoIpc(
    siteInfoWebContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata',
    overrides.activeWebContents ?? (() => undefined),
    overrides.reloadActiveTab ?? reloadActiveTab,
    overrides.openSiteSettings ?? openSiteSettings,
    overrides.openExtensions ?? openExtensions
  )
  return { reloadActiveTab, openSiteSettings, openExtensions }
}

describe('registerSiteInfoIpc -- applyUpdate', () => {
  it('takes the update for the popup\'s fixed origin, whatever origin the command names', async () => {
    const controller = fakeController()
    register(controller)

    const result = await dispatch({ type: 'applyUpdate', cid: 'bafyexample', origin: 'https://evil.example' })

    expect(controller.applyUpdate).toHaveBeenCalledWith(ORIGIN, 'bafyexample', undefined)
    expect(result).toEqual({ ok: true })
  })

  it('asks in the tab in front, so the question is drawn where the person is looking', async () => {
    const controller = fakeController()
    const { tab } = tabWithCookies()
    register(controller, { activeWebContents: () => tab })

    await dispatch({ type: 'applyUpdate', cid: 'bafyexample' })

    expect(controller.applyUpdate).toHaveBeenCalledWith(ORIGIN, 'bafyexample', expect.objectContaining({ contents: expect.any(Function), stillOn: expect.any(Function) }))
  })

  it('refuses a CID that is not a string, without reaching the controller', async () => {
    const controller = fakeController()
    register(controller)

    for (const cid of [undefined, 7, null, { x: 1 }]) {
      expect(await dispatch({ type: 'applyUpdate', cid })).toEqual({ ok: false, reason: 'no such offer' })
    }
    expect(controller.applyUpdate).not.toHaveBeenCalled()
  })

  it('refuses the command from a frame that is not the popup\'s own', async () => {
    const controller = fakeController()
    register(controller)

    await dispatch({ type: 'applyUpdate', cid: 'bafyexample' }, OTHER_FRAME_URL)

    expect(controller.applyUpdate).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- the switch only a tab\'s popup has', () => {
  it('answers nothing to "Always use for this site": a website\'s own popup keeps its entry with its switches', async () => {
    const controller = fakeController()
    register(controller)
    expect(await dispatch({ type: 'setSiteAlways', on: true, shownOrigin: ORIGIN })).toBeUndefined()
    expect(controller.setTunnel).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- the account a site let its own integration use', () => {
  it('takes the grant back for the popup\'s own origin and the declaration the row names, then answers the info after', async () => {
    const controller = fakeController()
    register(controller)
    expect(await dispatch({ type: 'accountSwitch', id: 'token' })).toEqual({ ok: true, info: EMPTY_INFO })
    expect(controller.revokeAccountSpecific).toHaveBeenCalledExactlyOnceWith(ORIGIN, 'token')
  })

  it('answers that nothing was switched when the site had let it use no account, and refuses an id that is not text', async () => {
    const controller = fakeController({ revokeAccountSpecific: vi.fn(() => false) })
    register(controller)
    expect(await dispatch({ type: 'accountSwitch', id: 'token' })).toMatchObject({ ok: false })
    expect(await dispatch({ type: 'accountSwitch', id: 7 })).toMatchObject({ ok: false })
    expect(controller.revokeAccountSpecific).toHaveBeenCalledTimes(1)
  })

  it('is refused from a frame that is not the popup\'s own', async () => {
    const controller = fakeController()
    register(controller)
    expect(await dispatch({ type: 'accountSwitch', id: 'token' }, OTHER_FRAME_URL)).toBeUndefined()
    expect(controller.revokeAccountSpecific).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- openIntegration', () => {
  const brought = (...rows: Array<{ id: string, added?: true }>): SiteInfo => ({ ...EMPTY_INFO, brings: rows.map((row) => ({ id: row.id, name: row.id, typeWords: 'search', addable: row.added !== true, ...(row.added === true ? { added: true as const } : {}) })) })
  const openFrom = (controller: SiteInfoController): ReturnType<typeof vi.fn> => {
    const openInternal = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined,
      undefined, undefined, undefined, undefined, undefined, undefined, undefined, openInternal)
    return openInternal
  }

  it('opens, in Settings, the card the controller names for a row the popup lists as added', async () => {
    const controller = fakeController({ siteInfoFor: vi.fn(async () => brought({ id: 'score', added: true })) })
    const openInternal = openFrom(controller)
    expect(await dispatch({ type: 'openIntegration', id: 'score' })).toBe(true)
    expect(controller.integrationPathFor).toHaveBeenCalledExactlyOnceWith(ORIGIN, 'score')
    expect(openInternal.mock.calls).toEqual([['settings', `/integrations/entry/${encodeURIComponent(`${ORIGIN}#score`)}`]])
  })

  it('opens nothing for a row that is still to be added, an id the popup does not list, or an id that is not text', async () => {
    const controller = fakeController({ siteInfoFor: vi.fn(async () => brought({ id: 'score', added: true }, { id: 'search' })) })
    const openInternal = openFrom(controller)
    expect(await dispatch({ type: 'openIntegration', id: 'search' })).toBe(false)
    expect(await dispatch({ type: 'openIntegration', id: 'elsewhere' })).toBe(false)
    expect(await dispatch({ type: 'openIntegration', id: 7 })).toBe(false)
    expect(openInternal).not.toHaveBeenCalled()
    expect(controller.integrationPathFor).not.toHaveBeenCalled()
  })

  it('is refused from a frame that is not the popup\'s own', async () => {
    const controller = fakeController({ siteInfoFor: vi.fn(async () => brought({ id: 'score', added: true })) })
    const openInternal = openFrom(controller)
    expect(await dispatch({ type: 'openIntegration', id: 'score' }, OTHER_FRAME_URL)).toBeUndefined()
    expect(openInternal).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- openHome', () => {
  function registerWithHome (home: string | undefined): ReturnType<typeof vi.fn> {
    const openHome = vi.fn()
    const controller = fakeController({ siteInfoFor: vi.fn(async () => ({ ...EMPTY_INFO, homeDomain: home })) })
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined, undefined, undefined, undefined, undefined, openHome)
    return openHome
  }

  it('opens the domain the controller reports as home, and ignores any a command names', async () => {
    const openHome = registerWithHome('app.eth')
    await dispatch({ type: 'openHome', domain: 'evil.example' })
    expect(openHome).toHaveBeenCalledExactlyOnceWith('app.eth')
  })

  it('does nothing when the manifest names no home', async () => {
    const openHome = registerWithHome(undefined)
    await dispatch({ type: 'openHome' })
    expect(openHome).not.toHaveBeenCalled()
  })

  it('does nothing for a frame that is not the popup\'s own', async () => {
    const openHome = registerWithHome('app.eth')
    await dispatch({ type: 'openHome' }, OTHER_FRAME_URL)
    expect(openHome).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- openSupport', () => {
  function registerWithSupport (issues: string | undefined): ReturnType<typeof vi.fn> {
    const openSupport = vi.fn()
    const controller = fakeController({ siteInfoFor: vi.fn(async () => ({ ...EMPTY_INFO, ...(issues === undefined ? {} : { supportIssues: issues }) })) })
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined, undefined, undefined, undefined, undefined, undefined, undefined, openSupport)
    return openSupport
  }

  it('opens the address the controller reports, and ignores any a command names', async () => {
    const openSupport = registerWithSupport('https://example.com/issues')
    await dispatch({ type: 'openSupport', url: 'https://evil.example/' })
    expect(openSupport).toHaveBeenCalledExactlyOnceWith('https://example.com/issues')
  })

  it('does nothing when the manifest names none', async () => {
    const openSupport = registerWithSupport(undefined)
    await dispatch({ type: 'openSupport' })
    expect(openSupport).not.toHaveBeenCalled()
  })

  it('opens nothing that is not an https address, whatever the controller holds', async () => {
    const openSupport = registerWithSupport('mailto:help@example.com')
    await dispatch({ type: 'openSupport' })
    expect(openSupport).not.toHaveBeenCalled()
  })

  it('does nothing for a frame that is not the popup\'s own', async () => {
    const openSupport = registerWithSupport('https://example.com/issues')
    await dispatch({ type: 'openSupport' }, OTHER_FRAME_URL)
    expect(openSupport).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- get / trust', () => {
  it('get calls siteInfoFor with the FIXED origin, never one read from the command', async () => {
    const controller = fakeController()
    register(controller)

    await dispatch({ type: 'get' })

    expect(controller.siteInfoFor).toHaveBeenCalledWith(ORIGIN)
  })

  it('trust calls siteTrustFor with the fixed origin and the tab in front, and returns what it resolves', async () => {
    const controller = fakeController({ siteTrustFor: vi.fn(async () => null) })
    register(controller, { activeWebContents: () => ({ id: 31 }) as unknown as import('electron').WebContents })

    const result = await dispatch({ type: 'trust' })

    expect(controller.siteTrustFor).toHaveBeenCalledWith(ORIGIN, 31)
    expect(result).toBeNull()
  })

  it('trust is read for no tab when none is in front', async () => {
    const controller = fakeController({ siteTrustFor: vi.fn(async () => null) })
    register(controller)

    await dispatch({ type: 'trust' })

    expect(controller.siteTrustFor).toHaveBeenCalledWith(ORIGIN, undefined)
  })

  it('refuses every command from a frame that is not the popup\'s own', async () => {
    const controller = fakeController()
    register(controller)

    await dispatch({ type: 'get' }, OTHER_FRAME)

    expect(controller.siteInfoFor).not.toHaveBeenCalled()
  })

  // A269: identity alone lets a `senderFrame` reference kept past a
  // navigation Electron re-points elsewhere still pass -- the SAME frame
  // object, but committed at a URL that is no longer the popup's own.
  it('refuses a command from the popup\'s own frame reference once its committed URL is no longer the popup\'s', async () => {
    const controller = fakeController()
    register(controller)
    const originalUrl = SITE_INFO_FRAME.url
    SITE_INFO_FRAME.url = 'https://attacker.example/'

    try {
      await dispatch({ type: 'get' })
      expect(controller.siteInfoFor).not.toHaveBeenCalled()
    } finally {
      SITE_INFO_FRAME.url = originalUrl
    }
  })
})

describe('registerSiteInfoIpc -- apply', () => {
  it('turns on and off through the controller and returns the fresh info', async () => {
    const controller = fakeController({ turnOn: vi.fn(async () => 'ok' as const) })
    register(controller)

    const result = await dispatch({
      type: 'apply',
      changes: [
        { capability: 'fs', on: true, shownPatterns: [] },
        { capability: 'tcp.connect', on: false, shownPatterns: [] }
      ]
    })

    expect(controller.turnOn).toHaveBeenCalledWith(ORIGIN, 'fs', [])
    expect(controller.turnOff).toHaveBeenCalledWith(ORIGIN, 'tcp.connect')
    expect(result).toEqual({ info: EMPTY_INFO, staleCapabilities: [], refusedCapabilities: [] })
  })

  it('collects which capabilities came back stale, without aborting the rest', async () => {
    const controller = fakeController({
      turnOn: vi.fn(async (_origin, capability) => (capability === 'fs' ? 'stale' as const : 'ok' as const))
    })
    register(controller)

    const result = await dispatch({
      type: 'apply',
      changes: [
        { capability: 'fs', on: true, shownPatterns: [] },
        { capability: 'id', on: true, shownPatterns: [] }
      ]
    })

    expect(controller.turnOn).toHaveBeenCalledTimes(2)
    expect((result as { staleCapabilities: readonly string[] }).staleCapabilities).toEqual(['fs'])
  })

  it('reports a capability the broker did not grant (no manifest loaded, or no longer declared), so the card does not tell the person to reload for it', async () => {
    const answers: Record<string, 'not-registered' | 'not-declared' | 'ok'> = { fs: 'not-registered', id: 'not-declared', 'tcp.connect': 'ok' }
    const controller = fakeController({ turnOn: vi.fn(async (_origin, capability) => answers[capability] ?? 'ok') })
    register(controller)

    const result = await dispatch({
      type: 'apply',
      changes: [
        { capability: 'fs', on: true, shownPatterns: [] },
        { capability: 'id', on: true, shownPatterns: [] },
        { capability: 'tcp.connect', on: true, shownPatterns: [] }
      ]
    })

    expect(result).toEqual({ info: EMPTY_INFO, staleCapabilities: [], refusedCapabilities: ['fs', 'id'] })
  })
})

describe('registerSiteInfoIpc -- revokePickedPath / reload / openSiteSettings', () => {
  it('revokePickedPath forwards the fixed origin and pickId, then returns the fresh info', async () => {
    const controller = fakeController()
    register(controller)

    const result = await dispatch({ type: 'revokePickedPath', pickId: 'pick-1' })

    expect(controller.revokePickedPath).toHaveBeenCalledWith(ORIGIN, 'pick-1')
    expect(result).toBe(EMPTY_INFO)
  })

  it('reviewPermissions gives the question back for the popup\'s own origin, then reloads the tab in front', async () => {
    const controller = fakeController()
    const { reloadActiveTab } = register(controller)
    await dispatch({ type: 'reviewPermissions', origin: 'https://other.example' })
    expect(controller.reviewPermissions).toHaveBeenCalledWith(ORIGIN)
    expect(reloadActiveTab).toHaveBeenCalledTimes(1)
  })

  it('reviewPermissions reloads nothing for an origin that was never let out of the question', async () => {
    const controller = fakeController({ reviewPermissions: vi.fn(async () => false) })
    const { reloadActiveTab } = register(controller)
    await dispatch({ type: 'reviewPermissions' })
    expect(reloadActiveTab).not.toHaveBeenCalled()
  })

  it('reload calls the injected reloadActiveTab, not a command with a tab id to trust', async () => {
    const { reloadActiveTab } = register(fakeController())
    await dispatch({ type: 'reload' })
    expect(reloadActiveTab).toHaveBeenCalledOnce()
  })

  it('openSiteSettings calls the injected callback', async () => {
    const { openSiteSettings } = register(fakeController())
    await dispatch({ type: 'openSiteSettings' })
    expect(openSiteSettings).toHaveBeenCalledOnce()
  })

  it('openSiteSettings opens Settings at its default section, openTunnelSettings at Tunnels, and at the browser-wide switch when asked', async () => {
    const { openSiteSettings } = register(fakeController())
    await dispatch({ type: 'openSiteSettings' })
    await dispatch({ type: 'openTunnelSettings', everywhere: false })
    await dispatch({ type: 'openTunnelSettings', everywhere: true })
    await dispatch({ type: 'openTunnelSettings', everywhere: '/privacy' })
    expect(openSiteSettings.mock.calls).toEqual([[], ['/tunnels'], ['/tunnels#route-everywhere'], ['/tunnels']])
  })

  const afterReply = async (): Promise<void> => { await new Promise<void>((resolve) => setImmediate(resolve)) }

  describe("the person's choice of where the site loads from", () => {
    it('setLoadFrom stores the choice for the popup\'s own origin, then reloads the tab', async () => {
      const controller = fakeController()
      const { reloadActiveTab } = register(controller)
      expect(await dispatch({ type: 'setLoadFrom', row: 'swarm-node', origin: 'https://evil.eth' })).toBe(true)
      expect(controller.setLoadFrom).toHaveBeenCalledWith(ORIGIN, 'swarm-node')
      expect(reloadActiveTab).not.toHaveBeenCalled()
      await afterReply()
      expect(reloadActiveTab).toHaveBeenCalledOnce()
      expect(await dispatch({ type: 'setLoadFrom', row: null })).toBe(true)
      expect(controller.setLoadFrom).toHaveBeenLastCalledWith(ORIGIN, null)
      await afterReply()
      expect(reloadActiveTab).toHaveBeenCalledTimes(2)
    })

    it('reloads the tab in front only once the site\'s service workers are gone, and every other tab of the site with it', async () => {
      const order: string[] = []
      let dropped = (): void => {}
      const controller = fakeController({
        afterLoadChoice: vi.fn(async () => { await new Promise<void>((resolve) => { dropped = resolve }); order.push('workers gone, other tabs reloaded') })
      })
      const front = { id: 'front' } as unknown as import('electron').WebContents
      const { reloadActiveTab } = register(controller, { activeWebContents: () => front, reloadActiveTab: () => { order.push('front reloaded') } })
      expect(await dispatch({ type: 'setLoadFrom', row: 'ipfs-node' })).toBe(true)
      await afterReply()
      expect(controller.afterLoadChoice).toHaveBeenCalledWith(ORIGIN, front)
      expect(order, 'the worker of the old source would answer a reload sent before it is gone').toEqual([])
      dropped()
      await afterReply()
      expect(order).toEqual(['workers gone, other tabs reloaded', 'front reloaded'])
      expect(reloadActiveTab).not.toHaveBeenCalled()
    })

    it('still reloads the tab in front when taking the workers off or reloading the other tabs fails', async () => {
      const failing = vi.spyOn(console, 'error').mockImplementation(() => {})
      const controller = fakeController({ afterLoadChoice: vi.fn(async () => { throw new Error('a tab went away') }) })
      const { reloadActiveTab } = register(controller)
      await dispatch({ type: 'setCrossCheck', on: true })
      await afterReply()
      expect(reloadActiveTab).toHaveBeenCalledOnce()
      failing.mockRestore()
    })

    it('setLoadFrom reloads nothing when the choice was not stored, and refuses a row that is not text', async () => {
      const controller = fakeController({ setLoadFrom: vi.fn(() => false) })
      const { reloadActiveTab } = register(controller)
      expect(await dispatch({ type: 'setLoadFrom', row: 'my-own-server' })).toBe(false)
      expect(await dispatch({ type: 'setLoadFrom', row: 7 })).toBe(false)
      await afterReply()
      expect(controller.setLoadFrom).toHaveBeenCalledTimes(1)
      expect(reloadActiveTab).not.toHaveBeenCalled()
    })

    it('setCrossCheck stores the switch for the popup\'s own origin, then reloads the tab, and refuses what is not a boolean', async () => {
      const controller = fakeController()
      const { reloadActiveTab } = register(controller)
      expect(await dispatch({ type: 'setCrossCheck', on: true })).toBe(true)
      expect(controller.setCrossCheck).toHaveBeenCalledWith(ORIGIN, true)
      await afterReply()
      expect(reloadActiveTab).toHaveBeenCalledOnce()
      expect(await dispatch({ type: 'setCrossCheck', on: 'yes' })).toBe(false)
      expect(controller.setCrossCheck).toHaveBeenCalledOnce()
      expect(reloadActiveTab).toHaveBeenCalledOnce()
    })

    it('both are refused from any frame but the popup\'s', async () => {
      const controller = fakeController()
      const { reloadActiveTab } = register(controller)
      await dispatch({ type: 'setLoadFrom', row: 'https' }, OTHER_FRAME_URL)
      await dispatch({ type: 'setCrossCheck', on: true }, OTHER_FRAME_URL)
      await afterReply()
      expect(controller.setLoadFrom).not.toHaveBeenCalled()
      expect(controller.setCrossCheck).not.toHaveBeenCalled()
      expect(reloadActiveTab).not.toHaveBeenCalled()
    })

    it("openLoadOrder opens the page of the shell at the load order's place, the one this handler names", async () => {
      const openInternal = vi.fn()
      registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined,
        undefined, undefined, undefined, undefined, undefined, undefined, undefined, openInternal)
      await dispatch({ type: 'openLoadOrder', page: 'settings', path: '/evil' })
      expect(openInternal.mock.calls).toEqual([['settings', '/integrations/loading']])
      expect(LOAD_ORDER_PLACE.url).toBe('orivon://settings/integrations/loading')
    })
  })

  it('certificate calls the injected callback, from the popup only', async () => {
    const openCertificate = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined, undefined, openCertificate)
    await dispatch({ type: 'certificate' })
    expect(openCertificate).toHaveBeenCalledOnce()
    await dispatch({ type: 'certificate' }, { url: 'https://evil.test/' })
    expect(openCertificate).toHaveBeenCalledOnce()
  })

  it('openScoreHelp calls the injected callback with no argument, from the popup only', async () => {
    const openScoreHelp = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined, undefined, undefined, undefined, undefined, undefined, openScoreHelp)
    await dispatch({ type: 'openScoreHelp', url: 'https://evil.test/' })
    expect(openScoreHelp).toHaveBeenCalledExactlyOnceWith()
    await dispatch({ type: 'openScoreHelp' }, { url: 'https://evil.test/' })
    expect(openScoreHelp).toHaveBeenCalledOnce()
  })

  it('openExtensions calls the injected callback', async () => {
    const { openExtensions } = register(fakeController())
    await dispatch({ type: 'openExtensions' })
    expect(openExtensions).toHaveBeenCalledOnce()
  })
})

describe('registerSiteInfoIpc -- sitePermissions / setSitePermission', () => {
  const VIEW = { rows: [], shown: [], isPrivate: false }
  function registerWith (access: SitePermissionsAccess): void {
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => undefined, () => undefined, () => undefined, undefined, undefined, access)
  }

  it('reads the permissions of the FIXED origin', async () => {
    const access = { view: vi.fn((_origin: string) => VIEW), set: vi.fn((_origin: string, _kind: unknown, _value: unknown) => VIEW), forgetAppAnswers: vi.fn() }
    registerWith(access)
    expect(await dispatch({ type: 'sitePermissions', origin: 'https://evil.test' })).toBe(VIEW)
    expect(access.view).toHaveBeenCalledWith(ORIGIN)
  })

  it('sets one answer for the fixed origin, whatever origin the command carries', async () => {
    const access = { view: vi.fn((_origin: string) => VIEW), set: vi.fn((_origin: string, _kind: unknown, _value: unknown) => VIEW), forgetAppAnswers: vi.fn() }
    registerWith(access)
    await dispatch({ type: 'setSitePermission', kind: 'camera', value: 'block', origin: 'https://evil.test' })
    expect(access.set).toHaveBeenCalledWith(ORIGIN, 'camera', 'block')
  })

  it('refuses a kind or a value that is not a string, and answers nothing from another frame', async () => {
    const access = { view: vi.fn((_origin: string) => VIEW), set: vi.fn((_origin: string, _kind: unknown, _value: unknown) => VIEW), forgetAppAnswers: vi.fn() }
    registerWith(access)
    expect(await dispatch({ type: 'setSitePermission', kind: 3, value: 'block' })).toBeNull()
    expect(await dispatch({ type: 'setSitePermission', kind: 'camera', value: { toString: 1 } })).toBeNull()
    await dispatch({ type: 'setSitePermission', kind: 'camera', value: 'block' }, OTHER_FRAME)
    await dispatch({ type: 'sitePermissions' }, OTHER_FRAME)
    expect(access.set).not.toHaveBeenCalled()
    expect(access.view).not.toHaveBeenCalled()
  })

  it('answers null when nothing was wired', async () => {
    register(fakeController())
    expect(await dispatch({ type: 'sitePermissions' })).toBeNull()
    expect(await dispatch({ type: 'setSitePermission', kind: 'camera', value: 'block' })).toBeNull()
  })
})

describe('registerSiteInfoIpc -- clearBrowserData', () => {
  const jar = { get: async () => [], remove: async () => {}, set: async () => {}, flushStore: async () => {} }

  it('clears the active tab\'s own session, scoped to the fixed origin, leaving cookies to be removed by host', async () => {
    const clearData = vi.fn(async () => {})
    const fakeTab = { session: { clearData, cookies: jar } } as unknown as import('electron').WebContents
    register(fakeController(), { activeWebContents: () => fakeTab })

    await expect(dispatch({ type: 'clearBrowserData' })).resolves.toBe(true)

    expect(clearData).toHaveBeenCalledWith({ origins: [ORIGIN], dataTypes: expect.not.arrayContaining(['cookies']) })
  })

  it('with no active tab, does nothing and says so rather than throwing', async () => {
    register(fakeController(), { activeWebContents: () => undefined })
    await expect(dispatch({ type: 'clearBrowserData' })).resolves.toBe(false)
  })

  it('also forgets the calls the site made to the person\'s AI models, whether or not the browser storage cleared', async () => {
    const clearData = vi.fn(async () => { throw new Error('boom') })
    const fakeTab = { session: { clearData, cookies: jar } } as unknown as import('electron').WebContents
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    const controller = fakeController()
    register(controller, { activeWebContents: () => fakeTab })

    await dispatch({ type: 'clearBrowserData' })

    expect(controller.forgetWebReads).toHaveBeenCalledWith(ORIGIN)
    logged.mockRestore()
  })

  it('a clearData failure is answered, not thrown back at the popup', async () => {
    const clearData = vi.fn(async () => { throw new Error('boom') })
    const fakeTab = { session: { clearData, cookies: jar } } as unknown as import('electron').WebContents
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    register(fakeController(), { activeWebContents: () => fakeTab })

    await expect(dispatch({ type: 'clearBrowserData' })).resolves.toBe(false)

    logged.mockRestore()
  })
})

describe('registerSiteInfoIpc -- data', () => {
  it('combines Orivon storage, cookie count and the browser storage estimate for the active tab', async () => {
    const { tab: fakeTab } = tabWithCookies()
    const controller = fakeController({ storageDeclarationFor: vi.fn(async () => ({ filesQuotaBytes: 20, codeVersion: '1.0.0' })) })
    register(controller, { activeWebContents: () => fakeTab })

    const result = await dispatch({ type: 'data' })

    expect(result).toEqual({
      cookieCount: 2,
      cookies: [
        expect.objectContaining({ name: 'sid', domain: '.app.example', secure: true, httpOnly: true, session: true }),
        expect.objectContaining({ name: 'theme', domain: 'app.example' })
      ],
      browserStorage: { usageBytes: 100, quotaBytes: 200 },
      orivonFilesBytes: 10,
      orivonFilesQuotaBytes: 20,
      orivonCodeBytes: 30,
      orivonCodeVersion: '1.0.0'
    })
  })

  it('with no active tab, still reports Orivon storage but no cookies or browser estimate', async () => {
    const controller = fakeController()
    register(controller, { activeWebContents: () => undefined })

    const result = await dispatch({ type: 'data' })

    expect(result).toMatchObject({ cookieCount: 0, browserStorage: null })
  })
})

describe('registerSiteInfoIpc -- cookies', () => {
  it('sends no cookie value, and none of another site\'s cookies', async () => {
    const { tab } = tabWithCookies()
    register(fakeController(), { activeWebContents: () => tab })

    const result = await dispatch({ type: 'data' })

    expect(JSON.stringify(result)).not.toContain('secret')
    expect(JSON.stringify(result)).not.toContain('other.example')
  })

  it('removes the one cookie a key names, from the active tab\'s session', async () => {
    const { tab, remove, flushStore } = tabWithCookies()
    register(fakeController(), { activeWebContents: () => tab })
    const data = await dispatch({ type: 'data' }) as { cookies: Array<{ key: string }> }

    await dispatch({ type: 'removeCookie', key: data.cookies[1]?.key })

    expect(remove).toHaveBeenCalledTimes(1)
    expect(remove).toHaveBeenCalledWith('http://app.example/', 'theme')
    expect(flushStore).toHaveBeenCalled()
  })

  it('ignores a key that names another site\'s cookie, a stale key and a key that is not text', async () => {
    const { tab, remove } = tabWithCookies()
    register(fakeController(), { activeWebContents: () => tab })

    await dispatch({ type: 'removeCookie', key: 'ffffffffffffffff' })
    await dispatch({ type: 'removeCookie', key: { toString: () => 'x' } })
    await dispatch({ type: 'removeCookie' })

    expect(remove).not.toHaveBeenCalled()
  })

  it('removes every cookie of the site and none of another with clearCookies', async () => {
    const { tab, remove } = tabWithCookies()
    register(fakeController(), { activeWebContents: () => tab })

    await dispatch({ type: 'clearCookies' })

    expect(remove.mock.calls.map((call) => call[1]).sort()).toEqual(['sid', 'theme'])
  })

  it('does nothing once the tab is on another origin, or with no tab', async () => {
    const away = tabWithCookies('https://other.example/')
    register(fakeController(), { activeWebContents: () => away.tab })
    await dispatch({ type: 'clearCookies' })
    await dispatch({ type: 'removeCookie', key: 'ffffffffffffffff' })
    expect(away.remove).not.toHaveBeenCalled()

    register(fakeController(), { activeWebContents: () => undefined })
    await expect(dispatch({ type: 'clearCookies' })).resolves.toBeUndefined()
  })

  it('refuses both commands from a frame that is not the popup\'s own', async () => {
    const { tab, remove } = tabWithCookies()
    register(fakeController(), { activeWebContents: () => tab })

    await dispatch({ type: 'clearCookies' }, OTHER_FRAME_URL)
    await dispatch({ type: 'removeCookie', key: 'ffffffffffffffff' }, OTHER_FRAME_URL)

    expect(remove).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- contentHeight', () => {
  it('a finite height reaches the injected callback', async () => {
    const onContentHeight = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, vi.fn(), vi.fn(), vi.fn(), onContentHeight)

    await dispatch({ type: 'contentHeight', height: 240 })

    expect(onContentHeight).toHaveBeenCalledWith(240)
  })

  it('NaN/Infinity never reach the callback', async () => {
    const onContentHeight = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, vi.fn(), vi.fn(), vi.fn(), onContentHeight)

    await dispatch({ type: 'contentHeight', height: Number.NaN })
    await dispatch({ type: 'contentHeight', height: Number.POSITIVE_INFINITY })

    expect(onContentHeight).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- close', () => {
  it('asks the popup to close, after the reply has gone, and only for the popup itself', async () => {
    const close = vi.fn()
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController(), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, vi.fn(), vi.fn(), vi.fn(), undefined, undefined, undefined, close)
    await dispatch({ type: 'close' })
    expect(close).not.toHaveBeenCalled()
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(close).toHaveBeenCalledTimes(1)
    await dispatch({ type: 'close' }, OTHER_FRAME_URL)
    await dispatch({ type: 'close' }, OTHER_FRAME)
    await new Promise((resolve) => { setImmediate(resolve) })
    expect(close).toHaveBeenCalledTimes(1)
  })
})

describe('registerSiteInfoIpc -- deleteLocalFile', () => {
  const FILE = 'file:///home/u/notes/app.html'

  it('deletes the data of the file the popup was opened for, whatever the command carries, and only for the popup itself', async () => {
    const deleteLocalFileData = vi.fn(async () => true)
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController({ deleteLocalFileData }), FILE, '/tmp/orivon-test-userdata', () => undefined, vi.fn(), vi.fn(), vi.fn())
    expect(await dispatch({ type: 'deleteLocalFile', key: 'file:///other.html' })).toBe(true)
    expect(deleteLocalFileData).toHaveBeenCalledExactlyOnceWith(FILE)
    expect(await dispatch({ type: 'deleteLocalFile' }, OTHER_FRAME)).toBeUndefined()
    expect(deleteLocalFileData).toHaveBeenCalledTimes(1)
  })

  it('shows no cookies for a local file, which has none of its own', async () => {
    const controller = fakeController({ storageDeclarationFor: vi.fn(async () => null) })
    const { tab } = tabWithCookies(FILE)
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, controller, FILE, '/tmp/orivon-test-userdata', () => tab, vi.fn(), vi.fn(), vi.fn())
    expect(await dispatch({ type: 'data' })).toMatchObject({ cookieCount: 0, cookies: [] })
  })
})
