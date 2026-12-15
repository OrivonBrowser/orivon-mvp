import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { webRequestOwnerFor } from '../../sessions/web-request-owner.js'
import { hasOwnProxy } from '../../route/own-proxy.js'
import { UNREACHABLE_PROXY } from '../../route/route-controller.js'
import { bindIntegrationCamera } from '../../sessions/integration-camera.js'
import { bindIntegrationHid } from '../../sessions/integration-hid.js'
import type { IntegrationHid } from '../../sessions/integration-hid.js'
import { servePanel } from '../hid-panel-route.js'
import { TEST_HOST_MARK } from '../../../broker/policy/principal.js'
import { clearHostPartition, clearHostStorage, confineHostSession, openHostSession, openSealedSession, SEAL_ORDER } from '../host-session.js'
import { hostPartition, partitionOfKind } from '../host-partition.js'
import { INDEX, pinInto, pinned } from './pinned-bundle.js'

const electron = vi.hoisted(() => ({ fromPartition: vi.fn() }))
vi.mock('electron', () => ({ session: { fromPartition: electron.fromPartition } }))

const ORIGIN = 'https://offer.example'
const DISCARD = 'PROXY 127.0.0.1:9'
type Verdict = { cancel?: boolean }
type BeforeRequest = (details: { url: string, resourceType?: string }, callback: (verdict: Verdict) => void) => void

interface Fake {
  readonly session: Session
  readonly calls: string[]
  readonly handled: Map<string, (request: Request) => Promise<Response>>
  readonly proxies: Array<{ proxyRules?: string, proxyBypassRules?: string }>
  listener: () => BeforeRequest
  /** What the next `resolveProxy` answers, in turn; the last answer repeats. */
  answers: string[]
  ownAtFirstProxy: () => boolean | undefined
  /** The device and `hid` check handlers in the order the session was given them: the denying ones first. */
  readonly deviceHandlers: Array<(details: unknown) => boolean>
  readonly checkHandlers: Array<(contents: unknown, permission: string, origin: string, details: unknown) => boolean>
  /** The permission request handlers in the order the session was given them. */
  readonly requestHandlers: Array<(contents: unknown, permission: string, callback: (allowed: boolean) => void, details: unknown) => void>
  /** The listeners `on` was given for the events the fake does not fire by itself. */
  readonly listeners: Map<string, Array<(...args: unknown[]) => void>>
}

function fakeSession (): Fake {
  const calls: string[] = []
  const handled = new Map<string, (request: Request) => Promise<Response>>()
  const proxies: Fake['proxies'] = []
  let before: BeforeRequest | undefined
  let ownAtFirstProxy: boolean | undefined
  const fake: Fake = {
    calls,
    handled,
    proxies,
    answers: [DISCARD],
    deviceHandlers: [],
    checkHandlers: [],
    requestHandlers: [],
    listeners: new Map(),
    listener: () => before!,
    ownAtFirstProxy: () => ownAtFirstProxy,
    session: undefined as unknown as Session
  }
  const target = {
    setDevicePermissionHandler: vi.fn((handler: (details: unknown) => boolean) => { fake.deviceHandlers.push(handler); calls.push(`device:${String(handler({ deviceType: 'usb', origin: '', device: {} }))}`) }),
    setPermissionCheckHandler: vi.fn((handler: (contents: unknown, permission: string, origin: string, details: unknown) => boolean) => { fake.checkHandlers.push(handler); calls.push(`check:${String(handler(undefined, 'media', '', {}))}`) }),
    setPermissionRequestHandler: vi.fn((handler: Fake['requestHandlers'][number]) => { fake.requestHandlers.push(handler); handler(undefined, 'media', (allowed) => { calls.push(`request:${String(allowed)}`) }, undefined) }),
    removeAllListeners: vi.fn((event: string) => { calls.push(`removeAll:${event}`) }),
    on: vi.fn((event: string, listener: (...args: unknown[]) => void) => {
      if (event === 'will-download') listener({ preventDefault: () => { calls.push(`${event}:prevented`) } })
      else fake.listeners.set(event, [...(fake.listeners.get(event) ?? []), listener])
    }),
    setSpellCheckerDictionaryDownloadURL: vi.fn((url: string) => { calls.push(`dictionary:${url}`) }),
    setSpellCheckerLanguages: vi.fn((languages: string[]) => { calls.push(`languages:${languages.join(',')}`) }),
    setSpellCheckerEnabled: vi.fn((enabled: boolean) => { calls.push(`spellcheck:${String(enabled)}`) }),
    webRequest: {
      onBeforeRequest: vi.fn((...args: unknown[]) => { before = args.length === 2 ? args[1] as BeforeRequest : undefined })
    },
    setProxy: vi.fn(async (config: Fake['proxies'][number]) => {
      ownAtFirstProxy ??= hasOwnProxy(target)
      proxies.push(config)
    }),
    resolveProxy: vi.fn(async () => (fake.answers.length > 1 ? fake.answers.shift() : fake.answers[0]) ?? 'DIRECT'),
    closeAllConnections: vi.fn(async () => { calls.push('closeAllConnections') }),
    clearStorageData: vi.fn(async () => { calls.push('clearStorageData') }),
    clearData: vi.fn(async () => { calls.push('clearData') }),
    protocol: {
      isProtocolHandled: (scheme: string) => handled.has(scheme),
      unhandle: (scheme: string) => { calls.push(`unhandle:${scheme}`); handled.delete(scheme) },
      handle: (scheme: string, handler: (request: Request) => Promise<Response>) => { calls.push(`handle:${scheme}`); handled.set(scheme, handler) }
    }
  }
  ;(fake as { session: Session }).session = target as unknown as Session
  return fake
}

/** What the composed listener answers for one request. */
async function verdictOf (fake: Fake, url: string, resourceType = 'xhr'): Promise<Verdict> {
  return await new Promise((resolve) => { fake.listener()({ url, resourceType }, resolve) })
}

const held = (): 'held' => 'held'

beforeEach(() => { electron.fromPartition.mockReset() })

describe('openHostSession', () => {
  async function open (fake: Fake, tunnelOf: (session: Session) => string | undefined = held): Promise<Session> {
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    return await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf })
  }

  it('makes the session of the declaration, in a partition named by the declaration alone', async () => {
    const fake = fakeSession()
    await open(fake)
    expect(electron.fromPartition).toHaveBeenCalledWith(hostPartition(ORIGIN, 'node'), { cache: false })
  })

  it('makes no session for a declaration that is not valid', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    await expect(openHostSession({ origin: ORIGIN, declarationId: 'Not Valid', source: { storage, bundleHash }, tunnelOf: held })).rejects.toThrow()
    expect(electron.fromPartition).not.toHaveBeenCalled()
  })

  it('makes the session of the host that tests an update for an install check only, in a partition of its own, and for no other kind of host and no other opener', async () => {
    const { storage, bundleHash } = await pinned(ORIGIN)
    const id = `node${TEST_HOST_MARK}`
    const spec = { origin: ORIGIN, declarationId: id, source: { storage, bundleHash }, tunnelOf: held }
    electron.fromPartition.mockReturnValue(fakeSession().session)
    await openHostSession({ ...spec, kind: 'install-check' })
    expect(electron.fromPartition).toHaveBeenCalledWith(partitionOfKind('install-check', ORIGIN, id), { cache: false })
    expect(partitionOfKind('install-check', ORIGIN, id)).not.toBe(hostPartition(ORIGIN, 'node'))
    electron.fromPartition.mockClear()
    await expect(openHostSession(spec)).rejects.toThrow()
    await expect(openHostSession({ ...spec, kind: 'installed' })).rejects.toThrow()
    await expect(openHostSession({ ...spec, kind: 'on-the-fly' })).rejects.toThrow()
    for (const partition of [partitionOfKind('install-check', ORIGIN, id) ?? '', hostPartition(ORIGIN, 'node') ?? '']) await expect(openSealedSession(partition, spec)).rejects.toThrow()
    expect(electron.fromPartition).not.toHaveBeenCalled()
  })

  it('points the session at the discard port with the loopback bypass taken away, having marked it as one that sets its own proxy first', async () => {
    const fake = fakeSession()
    await open(fake)
    expect(fake.proxies[0]).toEqual({ mode: 'fixed_servers', proxyRules: UNREACHABLE_PROXY, proxyBypassRules: '<-loopback>' })
    expect(fake.ownAtFirstProxy()).toBe(true)
  })

  it('denies every permission and device, cancels downloads, and turns the spellchecker off with its dictionary address on the discard port', async () => {
    const fake = fakeSession()
    await open(fake)
    for (const call of ['device:false', 'check:false', 'request:false', 'will-download:prevented', 'languages:', 'spellcheck:false', `dictionary:${UNREACHABLE_PROXY}/dictionaries/`]) expect(fake.calls, call).toContain(call)
    expect(fake.calls.indexOf(`dictionary:${UNREACHABLE_PROXY}/dictionaries/`), 'the address is set before the languages').toBeLessThan(fake.calls.indexOf('languages:'))
  })

  describe('the device questions of an installed integration', () => {
    const PRINCIPAL = 'integration:https://offer.example#node'
    const bound = (): IntegrationHid & { readonly asked: string[] } => {
      const asked: string[] = []
      return {
        asked,
        mayUse: (principal) => { asked.push(`use:${principal}`); return true },
        devicePermission: (principal) => { asked.push(`device:${principal}`); return true },
        select: async () => '',
        approvedNames: () => [],
        forget: (principal, device) => { asked.push(`forget:${principal}:${String(device)}`) }
      }
    }
    afterEach(() => { bindIntegrationHid(undefined) })

    async function installed (fake: Fake, kind: 'installed' | 'on-the-fly' = 'installed', runs: (() => boolean) | null = () => true): Promise<void> {
      electron.fromPartition.mockReturnValue(fake.session)
      const { storage, bundleHash } = await pinned(ORIGIN)
      await openHostSession({ origin: ORIGIN, declarationId: 'node', kind, source: { storage, bundleHash }, tunnelOf: held, ...(runs === null ? {} : { runs }) })
    }
    const deviceFor = (origin: string, deviceType = 'hid'): unknown => ({ deviceType, origin, device: 'd' })

    it('gives the installed host handlers that ask for its own principal and answer only for its own origin', async () => {
      const hid = bound()
      bindIntegrationHid(hid)
      const fake = fakeSession()
      await installed(fake)
      const device = fake.deviceHandlers.at(-1)!
      const check = fake.checkHandlers.at(-1)!
      expect(device(deviceFor(ORIGIN))).toBe(true)
      expect(device(deviceFor('https://other.example'))).toBe(false)
      expect(device(deviceFor(ORIGIN, 'usb'))).toBe(false)
      expect(check(undefined, 'hid', ORIGIN, {})).toBe(true)
      expect(check(undefined, 'hid', 'https://other.example', {})).toBe(false)
      expect(check(undefined, 'hid', ORIGIN, { embeddingOrigin: 'https://other.example' })).toBe(false)
      expect(check(undefined, 'media', ORIGIN, {})).toBe(false)
      expect(hid.asked.every((entry) => entry.endsWith(PRINCIPAL))).toBe(true)
    })

    it('answers no to every device question while no row of the integration lets it run, whatever the record holds, and yes again when one does', async () => {
      const hid = bound()
      bindIntegrationHid(hid)
      let running = true
      const fake = fakeSession()
      await installed(fake, 'installed', () => running)
      const device = fake.deviceHandlers.at(-1)!
      const check = fake.checkHandlers.at(-1)!
      expect([device(deviceFor(ORIGIN)), check(undefined, 'hid', ORIGIN, {})]).toEqual([true, true])
      running = false
      expect([device(deviceFor(ORIGIN)), check(undefined, 'hid', ORIGIN, {})]).toEqual([false, false])
      running = true
      expect([device(deviceFor(ORIGIN)), check(undefined, 'hid', ORIGIN, {})]).toEqual([true, true])
    })

    it('answers no to every device question when the session was given no say on whether the integration runs, or the question fails', async () => {
      bindIntegrationHid(bound())
      vi.spyOn(console, 'error').mockImplementation(() => {})
      const silent = fakeSession()
      await installed(silent, 'installed', null)
      expect([silent.deviceHandlers.at(-1)!(deviceFor(ORIGIN)), silent.checkHandlers.at(-1)!(undefined, 'hid', ORIGIN, {})]).toEqual([false, false])
      const failing = fakeSession()
      await installed(failing, 'installed', () => { throw new Error('the rows are gone') })
      expect([failing.deviceHandlers.at(-1)!(deviceFor(ORIGIN)), failing.checkHandlers.at(-1)!(undefined, 'hid', ORIGIN, {})]).toEqual([false, false])
    })

    it('answers no, without the device feature bound', async () => {
      const fake = fakeSession()
      await installed(fake)
      expect(fake.deviceHandlers.at(-1)!(deviceFor(ORIGIN))).toBe(false)
      expect(fake.checkHandlers.at(-1)!(undefined, 'hid', ORIGIN, {})).toBe(false)
    })

    it('leaves the session of an integration the site brought for itself denying every device', async () => {
      bindIntegrationHid(bound())
      const fake = fakeSession()
      await installed(fake, 'on-the-fly')
      expect(fake.deviceHandlers).toHaveLength(1)
      expect(fake.checkHandlers).toHaveLength(1)
    })

    it('forgets a device the integration gave back, for its principal, once however often the host starts', async () => {
      const hid = bound()
      bindIntegrationHid(hid)
      const fake = fakeSession()
      await installed(fake)
      await installed(fake)
      expect(fake.listeners.get('hid-device-revoked')).toHaveLength(1)
      fake.listeners.get('hid-device-revoked')![0]!({}, { device: 'nano' })
      expect(hid.asked).toEqual([`forget:${PRINCIPAL}:nano`])
    })

    it('cancels a device question that comes from no placed panel, and never leaves it to Electron', async () => {
      bindIntegrationHid(bound())
      const fake = fakeSession()
      await installed(fake)
      const answers: string[] = []
      let prevented = 0
      fake.listeners.get('select-hid-device')![0]!({ preventDefault: () => { prevented += 1 } }, { frame: null, deviceList: [] }, (id: string) => { answers.push(id) })
      expect(prevented).toBe(1)
      expect(answers).toEqual([''])
    })
  })

  describe('the camera of an installed integration\'s panel', () => {
    const PRINCIPAL = 'integration:https://offer.example#node'
    afterEach(() => { bindIntegrationCamera(undefined) })

    async function installed (fake: Fake, kind: 'installed' | 'on-the-fly' = 'installed', runs: (() => boolean) | null = () => true): Promise<void> {
      electron.fromPartition.mockReturnValue(fake.session)
      const { storage, bundleHash } = await pinned(ORIGIN)
      await openHostSession({ origin: ORIGIN, declarationId: 'node', kind, source: { storage, bundleHash }, tunnelOf: held, ...(runs === null ? {} : { runs }) })
    }
    const servedPanel = (): { readonly contents: unknown, readonly told: () => number } => {
      let told = 0
      const contents = { isDestroyed: () => false }
      servePanel(contents as never, { placed: () => true, cameraOn: () => { told += 1 } })
      return { contents, told: () => told }
    }
    const asks = (fake: Fake, contents: unknown, details: unknown): boolean[] => {
      const answers: boolean[] = []
      fake.requestHandlers.at(-1)!(contents, 'media', (allowed) => { answers.push(allowed) }, details)
      return answers
    }
    const video = { isMainFrame: true, requestingUrl: `${ORIGIN}/panel.html`, mediaTypes: ['video'] }

    it('answers video to the top frame of a served panel while the record holds the grant, and tells the panel', async () => {
      bindIntegrationCamera({ mayUse: (principal) => principal === PRINCIPAL })
      const fake = fakeSession()
      await installed(fake)
      const panel = servedPanel()
      expect(asks(fake, panel.contents, video)).toEqual([true])
      expect(panel.told()).toBe(1)
      expect(fake.checkHandlers.at(-1)!(panel.contents, 'media', ORIGIN, { isMainFrame: true, mediaType: 'video', securityOrigin: ORIGIN })).toBe(true)
    })

    it('answers no to the camera while no row of the integration lets it run, whatever the record holds, and tells the panel nothing', async () => {
      bindIntegrationCamera({ mayUse: () => true })
      let running = false
      const fake = fakeSession()
      await installed(fake, 'installed', () => running)
      const panel = servedPanel()
      const check = (): boolean => fake.checkHandlers.at(-1)!(panel.contents, 'media', ORIGIN, { isMainFrame: true, mediaType: 'video', securityOrigin: ORIGIN })
      expect([asks(fake, panel.contents, video), check(), panel.told()]).toEqual([[false], false, 0])
      running = true
      expect([asks(fake, panel.contents, video), check(), panel.told()]).toEqual([[true], true, 1])
      running = false
      expect([asks(fake, panel.contents, video), check(), panel.told()]).toEqual([[false], false, 1])
    })

    it('answers no to the camera when the session was given no say on whether the integration runs', async () => {
      bindIntegrationCamera({ mayUse: () => true })
      const fake = fakeSession()
      await installed(fake, 'installed', null)
      const panel = servedPanel()
      expect(asks(fake, panel.contents, video)).toEqual([false])
      expect(panel.told()).toBe(0)
    })

    it('refuses the microphone, the screen and every other permission, the hidden host, and an integration the record does not give the camera', async () => {
      const fake = fakeSession()
      bindIntegrationCamera({ mayUse: () => true })
      await installed(fake)
      const panel = servedPanel()
      expect(asks(fake, panel.contents, { ...video, mediaTypes: ['video', 'audio'] })).toEqual([false])
      expect(asks(fake, panel.contents, { ...video, mediaTypes: [] })).toEqual([false])
      expect(asks(fake, { isDestroyed: () => false }, video)).toEqual([false])
      const answers: boolean[] = []
      for (const permission of ['display-capture', 'geolocation', 'notifications', 'hid']) fake.requestHandlers.at(-1)!(panel.contents, permission, (allowed) => { answers.push(allowed) }, video)
      expect(answers).toEqual([false, false, false, false])
      for (const permission of ['display-capture', 'geolocation', 'notifications']) expect(fake.checkHandlers.at(-1)!(panel.contents, permission, ORIGIN, { isMainFrame: true, mediaType: 'video' }), permission).toBe(false)
      expect(fake.checkHandlers.at(-1)!(panel.contents, 'media', ORIGIN, { isMainFrame: true, mediaType: 'audio' })).toBe(false)
      bindIntegrationCamera({ mayUse: () => false })
      expect(asks(fake, panel.contents, video)).toEqual([false])
      bindIntegrationCamera(undefined)
      expect(asks(fake, panel.contents, video)).toEqual([false])
    })

    it('answers no when the record cannot be read, and leaves the session of an integration the site brought for itself denying everything', async () => {
      bindIntegrationCamera({ mayUse: () => { throw new Error('the record is gone') } })
      const fake = fakeSession()
      await installed(fake)
      const panel = servedPanel()
      vi.spyOn(console, 'error').mockImplementation(() => {})
      expect(asks(fake, panel.contents, video)).toEqual([false])
      expect(fake.checkHandlers.at(-1)!(panel.contents, 'media', ORIGIN, { isMainFrame: true, mediaType: 'video' })).toBe(false)
      const brought = fakeSession()
      bindIntegrationCamera({ mayUse: () => true })
      await installed(brought, 'on-the-fly')
      expect(brought.requestHandlers).toHaveLength(1)
      expect(brought.checkHandlers).toHaveLength(1)
      expect(asks(brought, panel.contents, video)).toEqual([false])
    })
  })

  it('answers https and http with the integration\'s own files, and refuses what is not its own', async () => {
    const fake = fakeSession()
    await open(fake)
    for (const scheme of ['https', 'http']) expect(fake.handled.has(scheme)).toBe(true)
    expect(await (await fake.handled.get('https')!(new Request(`${ORIGIN}/`))).text()).toBe(INDEX)
    expect((await fake.handled.get('https')!(new Request('https://granted.example/'))).status).toBe(404)
    expect((await fake.handled.get('http')!(new Request('http://granted.example/'))).status).toBe(404)
  })

  it('builds its handler again at every start, so a session that outlived an uninstall serves the new bundle', async () => {
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    const first = fake.handled.get('https')!
    const changed = await pinInto(storage, ORIGIN, { '/page.js': 'window.integration = 2' })
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash: changed }, tunnelOf: held })
    expect(fake.calls.filter((call) => call === 'unhandle:https')).toHaveLength(1)
    expect(fake.handled.get('https')).not.toBe(first)
    expect(await (await fake.handled.get('https')!(new Request(`${ORIGIN}/page.js`))).text()).toBe('window.integration = 2')
    expect((await first(new Request(`${ORIGIN}/page.js`))).status, 'the first handler still serves its own pin').toBe(200)
  })

  it('serves nothing when the session cannot be confined, and when it is not held', async () => {
    const wrong = fakeSession()
    wrong.answers = ['PROXY 127.0.0.1:5555']
    await expect(open(wrong)).rejects.toThrow('confined')
    expect(wrong.handled.size).toBe(0)
    const open2 = fakeSession()
    await expect(open(open2, () => undefined)).rejects.toThrow('confined')
    expect(open2.handled.size).toBe(0)
  }, 10_000)

  it('sets the proxy again when a stop by the route controller lands after it', async () => {
    const fake = fakeSession()
    // The dead end the controller points a new session at while the whole browser is on a tunnel, then the discard port.
    fake.answers = ['PROXY 127.0.0.1:5555', DISCARD]
    await open(fake)
    expect(fake.proxies).toHaveLength(2)
  })

  it('treats a loopback address answered as direct as not confined: the implicit bypass must be gone', async () => {
    const fake = fakeSession()
    fake.session.resolveProxy = vi.fn(async (url: string) => url.includes('127.0.0.1') ? 'DIRECT' : DISCARD)
    await expect(confineHostSession(fake.session, held)).rejects.toThrow('confined')
  }, 10_000)
})

describe('the seal, registered through the web-request owner', () => {
  async function opened (): Promise<Fake> {
    const fake = fakeSession()
    // The route guard and the local-node port gate are already on the session when the host is made.
    const owner = webRequestOwnerFor(fake.session)
    owner.onBeforeRequest(-2, { urls: ['http://*/*', 'https://*/*'] }, () => true, (details, current) => { fake.calls.push(`guard:${details.url}`); return current })
    owner.onBeforeRequest(0, { urls: ['<all_urls>'] }, () => true, (details, current) => { fake.calls.push(`gate:${details.url}`); return current })
    electron.fromPartition.mockReturnValue(fake.session)
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    return fake
  }

  it('runs before the route guard, and cancels a WebSocket, another origin and plain http', async () => {
    expect(SEAL_ORDER).toBeLessThan(-2)
    const fake = await opened()
    for (const url of ['wss://offer.example/socket', 'ws://offer.example/socket', 'https://granted.example/', 'http://offer.example/', 'https://offer.example:8443/']) {
      expect(await verdictOf(fake, url), url).toEqual({ cancel: true })
    }
    expect(fake.calls.filter((call) => call.startsWith('guard:') || call.startsWith('gate:')), 'a cancel ends the chain').toEqual([])
  })

  it('cancels a request it cannot judge, and the chain ends there', async () => {
    const fake = await opened()
    // A request with no readable address makes the seal's own test throw.
    expect(await verdictOf(fake, undefined as unknown as string)).toEqual({ cancel: true })
    expect(fake.calls.filter((call) => call.startsWith('guard:') || call.startsWith('gate:'))).toEqual([])
  })

  it('lets the integration\'s own origin and data and blob addresses on to the guard and the gate', async () => {
    const fake = await opened()
    for (const url of [`${ORIGIN}/page.js`, 'data:text/plain,x', `blob:${ORIGIN}/6f1c`]) expect(await verdictOf(fake, url), url).toEqual({})
    expect(fake.calls).toContain(`guard:${ORIGIN}/page.js`)
    expect(fake.calls).toContain(`gate:${ORIGIN}/page.js`)
  })

  it('stays registered, with the guard and the gate, after a later registration on the same session', async () => {
    const fake = await opened()
    webRequestOwnerFor(fake.session).onBeforeRequest(5, { urls: ['<all_urls>'] }, () => true, (details, current) => { fake.calls.push(`later:${details.url}`); return current })
    expect(await verdictOf(fake, 'https://granted.example/')).toEqual({ cancel: true })
    expect(await verdictOf(fake, `${ORIGIN}/page.js`)).toEqual({})
    for (const prefix of ['guard', 'gate', 'later']) expect(fake.calls, prefix).toContain(`${prefix}:${ORIGIN}/page.js`)
  })

  it('is registered once for a session started twice', async () => {
    const fake = await opened()
    const { storage, bundleHash } = await pinned(ORIGIN)
    await openHostSession({ origin: ORIGIN, declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })
    expect(await verdictOf(fake, `${ORIGIN}/page.js`)).toEqual({})
    expect(fake.calls.filter((call) => call === `guard:${ORIGIN}/page.js`)).toHaveLength(1)
  })

  it('refuses to be moved to another origin', async () => {
    await opened()
    const { storage, bundleHash } = await pinned('https://other.example')
    await expect(openHostSession({ origin: 'https://other.example', declarationId: 'node', source: { storage, bundleHash }, tunnelOf: held })).rejects.toThrow('one origin')
  })
})

describe('clearHostStorage', () => {
  it('closes the connections and clears every kind of storage and data', async () => {
    const fake = fakeSession()
    await clearHostStorage(fake.session)
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
    expect(fake.session.clearStorageData).toHaveBeenCalledWith()
    expect(fake.session.clearData).toHaveBeenCalledWith()
  })
})

describe('clearHostPartition', () => {
  let userData = ''
  beforeEach(() => { userData = mkdtempSync(join(tmpdir(), 'orivon-test-host-partition-')) })
  afterEach(() => { rmSync(userData, { recursive: true, force: true }) })

  it('clears a persistent partition the profile holds, having marked it as one that sets its own proxy', async () => {
    mkdirSync(join(userData, 'Partitions', 'integration-abc'), { recursive: true })
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    await clearHostPartition('persist:integration-abc', userData)
    expect(electron.fromPartition).toHaveBeenCalledWith('persist:integration-abc', { cache: false })
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
    expect(hasOwnProxy(fake.session)).toBe(true)
  })

  it('makes no session for a persistent partition no host ever made', async () => {
    await clearHostPartition('persist:integration-abc', userData)
    expect(electron.fromPartition).not.toHaveBeenCalled()
  })

  it('clears an in-memory partition whether or not this run made it', async () => {
    const fake = fakeSession()
    electron.fromPartition.mockReturnValue(fake.session)
    await clearHostPartition('integration-abc', userData)
    expect(electron.fromPartition).toHaveBeenCalledWith('integration-abc', { cache: false })
    expect(fake.calls).toEqual(['closeAllConnections', 'clearStorageData', 'clearData'])
  })
})
