import { describe, expect, it, vi } from 'vitest'
import type { SiteInfoController } from '../site-info-controller.js'
import type { SiteInfo } from '../site-info.js'
import { TOR_KEY, TOR_PRINCIPAL } from './tunnel-fixtures.test-helpers.js'
import { followInstalledTunnels } from '../../route/tunnel-keys.js'

// The tunnel commands of the site-info popup's channel -- setTunnel, setBrowserTunnel, setNodesTunnel, setProxyAddress and
// testTunnel: each moves the popup's own origin or the whole browser, never one a command payload names, and answers nothing
// to a sender that is not the popup.

const handlers = new Map<string, (event: unknown, command: unknown) => unknown>()

vi.mock('../site-data-runner.js', () => ({
  orivonStorageFor: vi.fn(async () => ({ filesBytes: 0, filesQuotaBytes: undefined, codeBytes: 0, codeVersion: undefined })),
  browserStorageEstimateFor: vi.fn(async () => null)
}))

const { registerSiteInfoIpc } = await import('../site-info-ipc.js')
const { SITE_INFO_COMMAND_CHANNEL } = await import('../../channels.js')

const POPUP_URL = 'app://orivon/site-info/index.html'
const SITE_INFO_FRAME = { url: POPUP_URL }
const siteInfoWebContents = { mainFrame: SITE_INFO_FRAME, ipc: { handle: (channel: string, fn: (event: unknown, command: unknown) => unknown) => { handlers.set(channel, fn) } } } as unknown as import('electron').WebContents
const OTHER_FRAME_URL = { url: 'https://evil.test/' }
const ORIGIN = 'https://app.example'

const EMPTY_INFO: SiteInfo = { origin: ORIGIN, displayOrigin: ORIGIN, claimedName: undefined, homeDomain: undefined, update: undefined, asked: false, capabilityRows: [], pickedPathRows: [], consentGranularity: 'all-or-nothing', extensionsOnSite: [], uses: [], chosen: [] }

function fakeController (overrides: Partial<SiteInfoController> = {}): SiteInfoController {
  return {
    siteInfoFor: vi.fn(async () => EMPTY_INFO),
    inSession: vi.fn((info: SiteInfo) => info),
    withBrowserTunnel: vi.fn((info: SiteInfo) => info),
    setBrowserTunnel: vi.fn(() => true),
    setNodesTunnel: vi.fn(() => true),
    setTunnel: vi.fn(async () => true),
    setProxyAddress: vi.fn(() => 'ok' as const),
    testTunnel: vi.fn(async () => null),
    ...overrides
  } as unknown as SiteInfoController
}

async function dispatch (command: unknown, senderFrame: unknown = SITE_INFO_FRAME): Promise<unknown> {
  const fn = handlers.get(SITE_INFO_COMMAND_CHANNEL)
  if (fn === undefined) throw new Error('registerSiteInfoIpc did not register a handler')
  return await fn({ senderFrame }, command)
}

function register (controller: SiteInfoController, overrides: Partial<{ activeWebContents: () => import('electron').WebContents | undefined }> = {}): void {
  registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, controller, ORIGIN, '/tmp/orivon-test-userdata', overrides.activeWebContents ?? (() => undefined), () => {}, () => {}, () => {})
}

describe('registerSiteInfoIpc -- setTunnel', () => {
  it('sends the popup\'s fixed origin through the tunnel asked for, or through none, whatever origin the command names, and returns the info after', async () => {
    const controller = fakeController()
    register(controller)

    const nym = await dispatch({ type: 'setTunnel', kind: 'nym', origin: 'https://evil.example' })
    const proxy = await dispatch({ type: 'setTunnel', kind: 'socks5' })
    const none = await dispatch({ type: 'setTunnel', kind: null })

    expect(controller.setTunnel).toHaveBeenNthCalledWith(1, ORIGIN, 'nym')
    expect(controller.setTunnel).toHaveBeenNthCalledWith(2, ORIGIN, 'socks5')
    expect(controller.setTunnel).toHaveBeenNthCalledWith(3, ORIGIN, null)
    for (const answer of [nym, proxy, none]) expect(answer).toEqual({ ok: true, info: EMPTY_INFO })
  })

  it('gives the info as the tab\'s session makes it, so a page opened through an app\'s tunnel is drawn as that tunnel\'s', async () => {
    const session = {}
    const inSession = vi.fn((info: SiteInfo) => ({ ...info, tunnelKind: 'nym' as const }))
    const controller = fakeController({ inSession })
    register(controller, { activeWebContents: () => ({ getURL: () => ORIGIN, session }) as unknown as import('electron').WebContents })
    expect(await dispatch({ type: 'setTunnel', kind: 'nym' })).toEqual({ ok: true, info: { ...EMPTY_INFO, tunnelKind: 'nym' } })
    expect(inSession).toHaveBeenCalledWith(EMPTY_INFO, session)
  })

  it('refuses a page whose tunnel is fixed (opened through an app\'s tunnel, or adopted into its session) without reaching the controller', async () => {
    const fixed = { ...EMPTY_INFO, tunnel: { fixed: 'opened' } } as unknown as SiteInfo
    const controller = fakeController({ inSession: vi.fn(() => fixed) })
    register(controller, { activeWebContents: () => ({ getURL: () => ORIGIN, session: {} }) as unknown as import('electron').WebContents })
    expect(await dispatch({ type: 'setTunnel', kind: 'nym' })).toEqual({ ok: false, info: fixed })
    expect(await dispatch({ type: 'setTunnel', kind: null })).toEqual({ ok: false, info: fixed })
    expect(controller.setTunnel).not.toHaveBeenCalled()
  })

  it('says it was not done when the controller could not', async () => {
    const controller = fakeController({ setTunnel: vi.fn(async () => false) })
    register(controller)
    expect(await dispatch({ type: 'setTunnel', kind: 'nym' })).toEqual({ ok: false, info: EMPTY_INFO })
  })

  it('refuses a value that is not a tunnel, without reaching the controller, and answers nothing from another frame', async () => {
    const controller = fakeController()
    register(controller)
    for (const kind of [undefined, 1, 'true', true, false, 'tor', 'off', 't-0123456789abcdef']) {
      expect(await dispatch({ type: 'setTunnel', kind })).toEqual({ ok: false, info: EMPTY_INFO })
    }
    expect(await dispatch({ type: 'setTunnel', kind: 'nym' }, OTHER_FRAME_URL)).toBeUndefined()
    expect(controller.setTunnel).not.toHaveBeenCalled()
  })
})

describe('registerSiteInfoIpc -- the tunnel of the whole browser', () => {
  it('sends the whole browser through the tunnel asked for, or through none, and returns the info after, never touching the site\'s own entry', async () => {
    const controller = fakeController()
    register(controller)
    for (const kind of ['nym', 'socks5', 'integration', null]) expect(await dispatch({ type: 'setBrowserTunnel', kind, origin: 'https://evil.example' }), String(kind)).toEqual({ ok: true, info: EMPTY_INFO })
    expect((controller.setBrowserTunnel as ReturnType<typeof vi.fn>).mock.calls).toEqual([['nym'], ['socks5'], ['integration'], [null]])
    expect(controller.setTunnel).not.toHaveBeenCalled()
  })

  it('says it was not done, with the info as it was, when the controller could not', async () => {
    register(fakeController({ setBrowserTunnel: vi.fn(() => false), setNodesTunnel: vi.fn(() => false) }))
    expect(await dispatch({ type: 'setBrowserTunnel', kind: 'nym' })).toEqual({ ok: false, info: EMPTY_INFO })
    expect(await dispatch({ type: 'setNodesTunnel', on: true })).toEqual({ ok: false, info: EMPTY_INFO })
  })

  it('refuses a browser-wide value that is not a tunnel, and a nodes value that is not a boolean, without reaching the controller', async () => {
    const controller = fakeController()
    register(controller)
    for (const kind of [undefined, 1, 'true', true, false, 'tor', 'off', 'direct']) expect(await dispatch({ type: 'setBrowserTunnel', kind }), String(kind)).toEqual({ ok: false, info: EMPTY_INFO })
    for (const on of [undefined, null, 1, 0, 'true', 'on', {}, []]) expect(await dispatch({ type: 'setNodesTunnel', on }), String(on)).toEqual({ ok: false, info: EMPTY_INFO })
    expect(controller.setBrowserTunnel).not.toHaveBeenCalled()
    expect(controller.setNodesTunnel).not.toHaveBeenCalled()
  })

  it('sets whether the nodes follow the tunnel for a true or a false, and answers nothing from another frame', async () => {
    const controller = fakeController()
    register(controller)
    expect(await dispatch({ type: 'setNodesTunnel', on: true })).toEqual({ ok: true, info: EMPTY_INFO })
    expect(await dispatch({ type: 'setNodesTunnel', on: false })).toEqual({ ok: true, info: EMPTY_INFO })
    expect((controller.setNodesTunnel as ReturnType<typeof vi.fn>).mock.calls).toEqual([[true], [false]])
    expect(await dispatch({ type: 'setBrowserTunnel', kind: 'nym' }, OTHER_FRAME_URL)).toBeUndefined()
    expect(await dispatch({ type: 'setNodesTunnel', on: true }, OTHER_FRAME_URL)).toBeUndefined()
    expect(controller.setBrowserTunnel).toHaveBeenCalledTimes(0)
    expect(controller.setNodesTunnel).toHaveBeenCalledTimes(2)
  })

  it('gives the info as the tab\'s session makes it, with the tunnel of the whole browser in it', async () => {
    const session = {}
    const inSession = vi.fn((info: SiteInfo) => ({ ...info, tunnelKind: 'nym' as const }))
    const withBrowserTunnel = vi.fn((info: SiteInfo) => ({ ...info, everywhere: true }))
    register(fakeController({ inSession, withBrowserTunnel }), { activeWebContents: () => ({ getURL: () => ORIGIN, session }) as unknown as import('electron').WebContents })
    expect(await dispatch({ type: 'setBrowserTunnel', kind: 'nym' })).toEqual({ ok: true, info: { ...EMPTY_INFO, tunnelKind: 'nym', everywhere: true } })
    expect(await dispatch({ type: 'get' })).toEqual({ ...EMPTY_INFO, tunnelKind: 'nym', everywhere: true })
  })
})

describe('registerSiteInfoIpc -- the proxy set from the menu', () => {
  it('saves the address the popup typed, whatever origin the command names, and returns the info after', async () => {
    const controller = fakeController({ setProxyAddress: vi.fn(() => 'ok' as const) })
    register(controller)
    expect(await dispatch({ type: 'setProxyAddress', text: '127.0.0.1:9150', origin: 'https://evil.example' })).toEqual({ ok: true, info: EMPTY_INFO })
    expect(controller.setProxyAddress).toHaveBeenCalledWith('127.0.0.1:9150')
  })

  it('says why it was not saved: the address is not one, or the settings hold it fixed', async () => {
    const controller = fakeController({ setProxyAddress: vi.fn(() => 'invalid' as const) })
    register(controller)
    expect(await dispatch({ type: 'setProxyAddress', text: 'nonsense' })).toEqual({ ok: false, reason: 'invalid', info: EMPTY_INFO })
    const fixed = fakeController({ setProxyAddress: vi.fn(() => 'refused' as const) })
    register(fixed)
    expect(await dispatch({ type: 'setProxyAddress', text: '127.0.0.1:9150' })).toEqual({ ok: false, reason: 'refused', info: EMPTY_INFO })
  })

  it('refuses a value that is not text without reaching the controller, and answers nothing from another frame', async () => {
    const controller = fakeController()
    register(controller)
    for (const text of [undefined, 1, null, {}, ['127.0.0.1:9050']]) expect(await dispatch({ type: 'setProxyAddress', text })).toEqual({ ok: false, reason: 'invalid', info: EMPTY_INFO })
    expect(await dispatch({ type: 'setProxyAddress', text: '127.0.0.1:9050' }, OTHER_FRAME_URL)).toBeUndefined()
    expect(controller.setProxyAddress).not.toHaveBeenCalled()
  })

  it('tests the tunnel the popup names, naming no address of its own, and nothing else', async () => {
    const controller = fakeController({ testTunnel: vi.fn(async () => ({ ok: true as const, authentication: 'none' as const })) })
    register(controller)
    expect(await dispatch({ type: 'testTunnel', kind: 'socks5', address: '10.0.0.1:1' })).toEqual({ ok: true, authentication: 'none' })
    expect(controller.testTunnel).toHaveBeenCalledWith('socks5')
    for (const kind of [undefined, 'tor', null, true]) expect(await dispatch({ type: 'testTunnel', kind }), String(kind)).toBeNull()
    expect(controller.testTunnel).toHaveBeenCalledTimes(1)
    expect(await dispatch({ type: 'testTunnel', kind: 'nym' }, OTHER_FRAME_URL)).toBeUndefined()
  })
})

describe('registerSiteInfoIpc -- testTunnel', () => {
  it('tests only a tunnel there is: an unknown key never reaches the controller', async () => {
    const controller = fakeController()
    register(controller)
    for (const kind of [undefined, 'tor', 't-0123456789abcdef']) expect(await dispatch({ type: 'testTunnel', kind }), String(kind)).toBeNull()
    expect(controller.testTunnel).not.toHaveBeenCalled()
    await dispatch({ type: 'testTunnel', kind: 'socks5' })
    expect(controller.testTunnel).toHaveBeenCalledWith('socks5')
  })
})

describe('registerSiteInfoIpc -- openTunnelPage', () => {
  followInstalledTunnels(() => [TOR_PRINCIPAL])

  const opened = async (command: unknown, senderFrame: unknown = SITE_INFO_FRAME): Promise<unknown[][]> => {
    const openInternal = vi.fn()
    const tunnelPageOf = vi.fn((key: string) => key === 'socks5' ? undefined : key === TOR_KEY ? 'com.example.tor' : undefined)
    registerSiteInfoIpc(siteInfoWebContents, POPUP_URL, fakeController({ tunnelPageOf }), ORIGIN, '/tmp/orivon-test-userdata', () => undefined, () => {}, () => {}, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, openInternal)
    await dispatch(command, senderFrame)
    return openInternal.mock.calls
  }

  it('opens the package page of a tunnel that has one, from its key alone', async () => {
    expect(await opened({ type: 'openTunnelPage', kind: TOR_KEY, url: 'https://evil.example' })).toEqual([['integrations', '/GUI/com.example.tor']])
  })

  it('opens nothing for a tunnel with no page, for text that is no tunnel key, or for another sender', async () => {
    for (const kind of ['socks5', 't-fedcba9876543210', 'https://evil.example', '../settings', 7]) expect(await opened({ type: 'openTunnelPage', kind })).toEqual([])
    expect(await opened({ type: 'openTunnelPage', kind: TOR_KEY }, OTHER_FRAME_URL)).toEqual([])
  })
})
