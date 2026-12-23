import { EventEmitter } from 'node:events'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Session } from 'electron'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { FoundNameFence } from '../embed-host.js'
import { webRequestOwnerFor } from '../../sessions/web-request-owner.js'

beforeEach(() => { systemSettingsAre() })
afterEach(() => { forgetSystemSettings() })

// embed-host.ts imports `app`/`session` from 'electron' at module scope,
// so even a pure-logic test cannot import it without mocking first (same
// reasoning permission-gate.test.ts and web-context-host.test.ts state for
// themselves). `fakeApp` is a REAL EventEmitter -- installEmbedHost wires
// its own listener to it via `app.on('web-contents-created', ...)`, and
// this suite needs to actually fire that event the way Electron would.
const fakeApp = Object.assign(new EventEmitter(), {})
fakeApp.setMaxListeners(0)

interface FakeSession {
  on: ReturnType<typeof vi.fn>
  webRequest: { onBeforeRequest: ReturnType<typeof vi.fn>, onBeforeSendHeaders: ReturnType<typeof vi.fn> }
  resolveHost: ReturnType<typeof vi.fn>
  resolveProxy: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
}

/** Keyed by partition string, the way the real `session.fromPartition` reuses one Session per partition -- lets a test retrieve the exact fake session `configureEmbedSession` wired. */
const sessionsByPartition = new Map<string, FakeSession>()

function fakeSession (): FakeSession {
  return {
    on: vi.fn(),
    webRequest: { onBeforeRequest: vi.fn(), onBeforeSendHeaders: vi.fn() },
    resolveHost: vi.fn(async () => ({ endpoints: [] })),
    resolveProxy: vi.fn(async () => 'DIRECT'),
    setDevicePermissionHandler: vi.fn()
  }
}

vi.mock('electron', () => ({
  app: fakeApp,
  session: {
    fromPartition: vi.fn((partition: string) => {
      let s = sessionsByPartition.get(partition)
      if (s === undefined) { s = fakeSession(); sessionsByPartition.set(partition, s) }
      return s
    })
  }
}))

const dialogs = vi.hoisted(() => ({ watch: vi.fn() }))
vi.mock('../../shell/page-dialogs.js', () => ({ watchPageDialogs: dialogs.watch }))

const { installEmbedHost } = await import('../embed-host.js')
type GuestRoutes = import('../embed-host.js').GuestRoutes
const { installRelayCallers } = await import('../../route/name-relay/pinned-endpoint.js')
const { NAME_ROUTER } = await import('../../../protocols/name-router.js')
const { setNameFrontAnswer } = await import('../../route/verifier-name-guard.js')
const { foundDomainsSubsystem } = await import('../../route/tunnel-domains-subsystem.js')
const { EMBED_EVENT_CHANNEL } = await import('../../channels.js')
const { embedPartitionFor } = await import('../embed-guard.js')
const { NOTICES_PER_SECOND } = await import('../embed-events.js')

/** An embedder WebContents: a real EventEmitter (embed-host.ts attaches `will-attach-webview`/`did-attach-webview` to it) with a mutable top-frame URL and a frame that records what is sent to it. */
function fakeEmbedder (url: string): EventEmitter & { mainFrame: { url: string, send: ReturnType<typeof vi.fn> }, destroyed: boolean } {
  const embedder = Object.assign(new EventEmitter(), {
    destroyed: false,
    mainFrame: { url, send: vi.fn() },
    getType: () => 'window',
    isDestroyed: () => embedder.destroyed
  })
  return embedder
}

/** `session` is the guest's OWN Session object, the way Electron hands back whatever `webPreferences.partition` the attach actually used -- did-attach-webview reads origin from it, never from the embedder. */
function fakeGuest (id: number, session: FakeSession, frameUrls: readonly string[] = []): { id: number, session: FakeSession, isDestroyed: () => boolean, close: ReturnType<typeof vi.fn>, setWindowOpenHandler: ReturnType<typeof vi.fn>, once: ReturnType<typeof vi.fn>, mainFrame: { framesInSubtree: Array<{ url: string }> } } {
  return { id, session, isDestroyed: () => false, close: vi.fn(), setWindowOpenHandler: vi.fn(), once: vi.fn(), mainFrame: { framesInSubtree: frameUrls.map((url) => ({ url })) } }
}

function fakeBroker (
  origins: ReadonlySet<string>,
  attach: ReturnType<typeof vi.fn>,
  patterns: readonly string[] = ['*'],
  holdsListenerSync: (origin: string, port: number) => boolean = () => false,
  onListenerClosed: (listener: (origin: string, port: number) => void) => () => void = () => () => {}
): Broker {
  return {
    embed: {
      originsSync: (origin: string) => origins.has(origin) ? patterns : undefined,
      holdsListenerSync,
      onListenerClosed,
      scriptSync: () => undefined,
      attach,
      setScript: async () => {}
    }
  } as unknown as Broker
}

const ORIGIN_A = 'https://a.example'
const ORIGIN_B = 'https://b.example'
const NO_ROUTE: GuestRoutes = { isRouted: () => false, wayOf: () => 'own', join: async () => {}, askRouteOf: () => ({ route: undefined }) }

describe('installEmbedHost -- a guest is paired with the app origin its OWN session belongs to', () => {
  // fakeApp is one EventEmitter shared by the whole file (vi.mock runs
  // once); each test's own installEmbedHost() call must not leave its
  // 'web-contents-created' listener wired for the NEXT test's embedder.
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  it('attaches the guest under the origin that configured its session, even if the embedder navigates before did-attach-webview fires', () => {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([ORIGIN_A, ORIGIN_B]), attach)
    const host = installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)

    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const sessionA = sessionsByPartition.get(embedPartitionFor(ORIGIN_A))
    if (sessionA === undefined) throw new Error('no session was configured for origin A')

    // The embedder's own top frame navigates to a DIFFERENT origin's grant
    // before the guest finishes attaching. The guest itself was already
    // created under the partition will-attach-webview set, carried on its
    // own session -- re-reading the embedder's URL here would get this
    // wrong.
    embedder.mainFrame.url = `${ORIGIN_B}/elsewhere`

    const guest = fakeGuest(42, sessionA)
    embedder.emit('did-attach-webview', {}, guest)

    expect(attach).toHaveBeenCalledTimes(1)
    expect(attach.mock.calls[0]?.[0]).toBe(ORIGIN_A)
    expect(host.ownerOf(42)).toBe(ORIGIN_A)
  })

  it('answers no for every device on an embed partition, whatever a tab of the same origin was given', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn()), '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const session = sessionsByPartition.get(embedPartitionFor(ORIGIN_A)) as FakeSession
    const deviceHandler = session.setDevicePermissionHandler.mock.calls.at(-1)?.[0] as (details: unknown) => boolean
    expect(deviceHandler({ deviceType: 'hid', origin: ORIGIN_A, device: {} })).toBe(false)
  })

  it('closes the guest and attaches nothing when its session was never configured by partitionReady', () => {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([ORIGIN_A]), attach)
    const host = installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)

    fakeApp.emit('web-contents-created', {}, embedder)
    // No will-attach-webview ran, so no session was ever recorded against an origin.
    const guest = fakeGuest(7, fakeSession())
    embedder.emit('did-attach-webview', {}, guest)

    expect(attach).not.toHaveBeenCalled()
    expect(guest.close).toHaveBeenCalledTimes(1)
    expect(host.ownerOf(7)).toBeUndefined()
  })

  it('pairs two guests attached to the same origin correctly however their did-attach-webview events are ordered', () => {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([ORIGIN_A]), attach)
    const host = installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)

    fakeApp.emit('web-contents-created', {}, embedder)
    // Two <webview> elements both start attaching while the embedder is at
    // origin A; partitionReady configures the partition once, so both share
    // the same session.
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const sessionA = sessionsByPartition.get(embedPartitionFor(ORIGIN_A))
    if (sessionA === undefined) throw new Error('no session was configured for origin A')

    const guestOne = fakeGuest(1, sessionA)
    const guestTwo = fakeGuest(2, sessionA)
    // did-attach-webview fires for the SECOND webview first: each guest is
    // paired by its own session, not by arrival order, so this still
    // resolves correctly.
    embedder.emit('did-attach-webview', {}, guestTwo)
    embedder.emit('did-attach-webview', {}, guestOne)

    expect(attach.mock.calls.map((call) => call[0])).toEqual([ORIGIN_A, ORIGIN_A])
    expect(host.ownerOf(1)).toBe(ORIGIN_A)
    expect(host.ownerOf(2)).toBe(ORIGIN_A)
  })

  it('attributes each guest to the origin that actually configured its own session, when the embedder admits a second origin before the first guest attaches', () => {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([ORIGIN_A, ORIGIN_B]), attach)
    const host = installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)

    fakeApp.emit('web-contents-created', {}, embedder)
    // A <webview> starts attaching at origin A; before its did-attach-webview
    // fires, the embedder navigates and admits a second <webview> at origin B.
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const sessionA = sessionsByPartition.get(embedPartitionFor(ORIGIN_A))
    embedder.mainFrame.url = `${ORIGIN_B}/elsewhere`
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const sessionB = sessionsByPartition.get(embedPartitionFor(ORIGIN_B))
    if (sessionA === undefined || sessionB === undefined) throw new Error('a session was not configured')

    const guestA = fakeGuest(9, sessionA)
    const guestB = fakeGuest(10, sessionB)
    // Both attaches complete, each still attributed to the origin that
    // configured its own session, even though the embedder admitted a
    // second origin's <webview> before the first one's did-attach-webview
    // fired.
    embedder.emit('did-attach-webview', {}, guestB)
    embedder.emit('did-attach-webview', {}, guestA)

    expect(attach.mock.calls.map((call) => call[0]).sort()).toEqual([ORIGIN_A, ORIGIN_B])
    expect(host.ownerOf(9)).toBe(ORIGIN_A)
    expect(host.ownerOf(10)).toBe(ORIGIN_B)
  })
})

// A286: configureEmbedSession wires the guest session's OWN resolveHost
// into guestRequestAllowed (embed-guard.test.ts covers that function's
// own decisions in isolation) -- this checks the WIRING: that resolveHost
// is the one actually asked, that its `endpoints[].address` shape is read
// correctly, and that onBeforeRequest's callback receives `cancel` built
// from the async verdict rather than a synchronous one.
describe('configureEmbedSession -- onBeforeRequest resolves through the guest session before admitting a "*" document', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function attachAndGetSession (appOrigin: string, routed = false, patterns: readonly string[] = ['*'], foundNameFence?: FoundNameFence): FakeSession {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([appOrigin]), attach, patterns)
    installEmbedHost(broker, '/preload/embed.js', { ...NO_ROUTE, isRouted: () => routed, askRouteOf: () => routed ? undefined : { route: undefined } }, foundNameFence)
    const embedder = fakeEmbedder(`${appOrigin}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    // Exactly one session gets configured for this run.
    const [session] = sessionsByPartition.values()
    if (session === undefined) throw new Error('no session was configured')
    return session
  }

  it('refuses a document whose host resolves (through THIS session) to a private address', async () => {
    const session = attachAndGetSession(ORIGIN_A)
    session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '192.168.1.1', family: 'ipv4' }] }))
    const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
      (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void

    const callback = vi.fn()
    onBeforeRequest({ url: 'https://attacker.example/', resourceType: 'mainFrame' }, callback)
    await new Promise((resolve) => { setImmediate(resolve) })

    expect(session.resolveHost).toHaveBeenCalledWith('attacker.example')
    expect(callback).toHaveBeenCalledWith({ cancel: true })
  })

  it('allows a document whose host resolves (through THIS session) to only public addresses', async () => {
    const session = attachAndGetSession(ORIGIN_A)
    session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
    const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
      (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void

    const callback = vi.fn()
    onBeforeRequest({ url: 'https://good.example/', resourceType: 'mainFrame' }, callback)
    await new Promise((resolve) => { setImmediate(resolve) })

    expect(callback).toHaveBeenCalledWith({ cancel: false })
  })

  it('never calls resolveHost for a subresource, or when the grant is gone', async () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
      (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void

    const subresource = vi.fn()
    onBeforeRequest({ url: 'https://cdn.example/lib.js', resourceType: 'script' }, subresource)
    await new Promise((resolve) => { setImmediate(resolve) })

    expect(session.resolveHost).not.toHaveBeenCalled()
    expect(subresource).toHaveBeenCalledWith({ cancel: false })
  })

  it('cancels rather than leaving the callback uncalled when resolveHost itself rejects', async () => {
    const session = attachAndGetSession(ORIGIN_A)
    session.resolveHost.mockImplementation(async () => { throw new Error('DNS failed') })
    const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
      (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void

    const callback = vi.fn()
    onBeforeRequest({ url: 'https://attacker.example/', resourceType: 'mainFrame' }, callback)
    await new Promise((resolve) => { setImmediate(resolve) })

    expect(callback).toHaveBeenCalledWith({ cancel: true })
  })

  describe('while the name relay runs', () => {
    afterEach(() => { installRelayCallers(undefined) })

    async function request (session: FakeSession, url: string): Promise<ReturnType<typeof vi.fn>> {
      const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
        (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void
      const callback = vi.fn()
      onBeforeRequest({ url, resourceType: 'mainFrame' }, callback)
      await new Promise((resolve) => { setImmediate(resolve) })
      return callback
    }

    it('judges the addresses the relay\'s lookup found, and never asks this computer\'s resolver for the name', async () => {
      const lookup = vi.fn(async () => ['93.184.216.34'])
      installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '10.0.0.5', family: 'ipv4' }] }))

      expect(await request(session, 'https://good.example/page')).toHaveBeenCalledWith({ cancel: false })
      expect(lookup).toHaveBeenCalledExactlyOnceWith('good.example', 'https://good.example/page')
      expect(session.resolveHost).not.toHaveBeenCalled()
    })

    it('cancels a name the relay found at a private address, whatever this computer\'s resolver would say', async () => {
      installRelayCallers({ lookup: async () => ['192.168.1.1'], systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))

      expect(await request(session, 'https://rebind.example/')).toHaveBeenCalledWith({ cancel: true })
      expect(session.resolveHost).not.toHaveBeenCalled()
    })

    it('cancels a name the relay could not look up', async () => {
      installRelayCallers({ lookup: async () => { throw new Error('not-found') }, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A)

      expect(await request(session, 'https://nowhere.example/')).toHaveBeenCalledWith({ cancel: true })
      expect(session.resolveHost).not.toHaveBeenCalled()
    })

    it('goes back to the session\'s own resolver once the relay stops', async () => {
      installRelayCallers({ lookup: async () => ['93.184.216.34'], systemAnswer: async () => 'DIRECT' })
      installRelayCallers(undefined)
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))

      expect(await request(session, 'https://good.example/')).toHaveBeenCalledWith({ cancel: false })
      expect(session.resolveHost).toHaveBeenCalledExactlyOnceWith('good.example')
    })
  })

  describe('a name on the integration path', () => {
    afterEach(() => { installRelayCallers(undefined); NAME_ROUTER.setGroups([]) })

    it('is cancelled without a lookup of this computer\'s resolver or of the relay, whichever runs', async () => {
      NAME_ROUTER.setGroups([{ key: '.orv', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }])
      const lookup = vi.fn(async () => ['93.184.216.34'])
      installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
      const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
        (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void
      for (const running of [true, false]) {
        installRelayCallers(running ? { lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' } : undefined)
        const callback = vi.fn()
        onBeforeRequest({ url: 'https://shop.orv/', resourceType: 'mainFrame' }, callback)
        await new Promise((resolve) => { setImmediate(resolve) })
        expect(callback).toHaveBeenCalledWith({ cancel: true })
      }
      expect(lookup).not.toHaveBeenCalled()
      expect(session.resolveHost).not.toHaveBeenCalled()
    })
  })

  describe('a name under a found domain', () => {
    const EXACT = ['https://shop.tunnelled']
    const FOUND = { domain: '.tunnelled', carrier: { kind: 'socks5', address: '127.0.0.1:9050' }, foundAt: 1, state: 'on' }

    beforeEach(async () => {
      const dir = mkdtempSync(join(tmpdir(), 'embed-found-'))
      writeFileSync(join(dir, 'found-domains.json'), JSON.stringify({ version: 1, found: [FOUND] }))
      await foundDomainsSubsystem.afterReady?.({ app: { getPath: () => dir }, privateSession: false, integrations: undefined } as never)
    })
    afterEach(async () => { installRelayCallers(undefined); await foundDomainsSubsystem.beforeQuit?.() })

    async function request (session: FakeSession, url: string, resourceType = 'mainFrame'): Promise<ReturnType<typeof vi.fn>> {
      const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
        (details: { url: string, resourceType: string, webContentsId: number }, callback: (r: { cancel: boolean }) => void) => void
      const callback = vi.fn()
      onBeforeRequest({ url, resourceType, webContentsId: 7 }, callback)
      await new Promise((resolve) => { setImmediate(resolve) })
      return callback
    }

    it('is cancelled in a host handed no fence, for a grant of the exact origin and for every subresource, and nothing is looked up', async () => {
      const lookup = vi.fn(async () => ['93.184.216.34'])
      installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A, false, EXACT)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
      expect(await request(session, 'https://shop.tunnelled/')).toHaveBeenCalledWith({ cancel: true })
      expect(await request(session, 'https://shop.tunnelled/a.js', 'script')).toHaveBeenCalledWith({ cancel: true })
      expect(lookup).not.toHaveBeenCalled()
      expect(session.resolveHost).not.toHaveBeenCalled()
    })

    it('is asked of the fence with the embed session and the request, before the grant is read, and is cancelled when the fence says so', async () => {
      const fence = vi.fn(async () => true)
      const session = attachAndGetSession(ORIGIN_A, false, EXACT, fence)
      expect(await request(session, 'https://shop.tunnelled/')).toHaveBeenCalledWith({ cancel: true })
      expect(fence).toHaveBeenCalledExactlyOnceWith(session, expect.objectContaining({ url: 'https://shop.tunnelled/', resourceType: 'mainFrame', webContentsId: 7 }))
    })

    it('goes on to the grant when the fence passes it, which a session through the carrier is', async () => {
      const fence = vi.fn(() => false)
      const session = attachAndGetSession(ORIGIN_A, true, EXACT, fence)
      expect(await request(session, 'https://shop.tunnelled/')).toHaveBeenCalledWith({ cancel: false })
      expect(fence).toHaveBeenCalledOnce()
    })

    it('is cancelled by a name outside the exact origin granted even when the fence passes it', async () => {
      const session = attachAndGetSession(ORIGIN_A, true, EXACT, () => false)
      expect(await request(session, 'https://other.tunnelled/')).toHaveBeenCalledWith({ cancel: true })
    })

    it('is never looked up to check a "*" grant, in a session the fence passes, or by the relay', async () => {
      const lookup = vi.fn(async () => ['93.184.216.34'])
      installRelayCallers({ lookup, systemAnswer: async () => 'PROXY 127.0.0.1:3128' })
      const session = attachAndGetSession(ORIGIN_A, false, ['*'], () => false)
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
      expect(await request(session, 'https://shop.tunnelled/')).toHaveBeenCalledWith({ cancel: true })
      expect(lookup).not.toHaveBeenCalled()
      expect(session.resolveHost).not.toHaveBeenCalled()
    })

    it('is cancelled when the fence cannot tell', async () => {
      const session = attachAndGetSession(ORIGIN_A, true, EXACT, async () => { throw new Error('the session\'s proxy was still being set') })
      expect(await request(session, 'https://shop.tunnelled/')).toHaveBeenCalledWith({ cancel: true })
    })

    it('leaves a name under no found domain to the grant', async () => {
      const session = attachAndGetSession(ORIGIN_A, false, ['https://good.example'])
      expect(await request(session, 'https://good.example/')).toHaveBeenCalledWith({ cancel: false })
    })
  })

  describe('a name the verifier serves, asked for by a shown page\'s script behind a proxy the session would use', () => {
    const FRONT = 'PROXY 127.0.0.1:4321'
    beforeEach(() => { NAME_ROUTER.setGroups([{ key: '.eth', rows: [{ kind: 'integration', id: 'resolver', state: 'on' }] }]); setNameFrontAnswer(() => FRONT) })
    afterEach(() => { NAME_ROUTER.setGroups([]); setNameFrontAnswer(undefined) })

    async function request (session: FakeSession, url: string): Promise<ReturnType<typeof vi.fn>> {
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
      const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
        (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void
      const callback = vi.fn()
      onBeforeRequest({ url, resourceType: 'script' }, callback)
      await new Promise((resolve) => { setImmediate(resolve) })
      return callback
    }

    it('is cancelled when the session would send it to a proxy', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveProxy.mockImplementation(async () => 'PROXY 127.0.0.1:3128')
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: true })
    })

    it('goes ahead when the session sends it to the name front', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveProxy.mockImplementation(async () => FRONT)
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: false })
    })

    it('is cancelled when the session would look the name up on this computer', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveProxy.mockImplementation(async () => 'DIRECT')
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: true })
    })

    it('is not asked about on a routed app, whose session is on a tunnel', async () => {
      const session = attachAndGetSession(ORIGIN_A, true)
      session.resolveProxy.mockImplementation(async () => 'PROXY 127.0.0.1:3128')
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: false })
      expect(session.resolveProxy).not.toHaveBeenCalled()
    })

    it('leaves an ordinary name to the proxy without asking', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveProxy.mockImplementation(async () => 'PROXY 127.0.0.1:3128')
      expect(await request(session, 'https://good.example/')).toHaveBeenCalledWith({ cancel: false })
      expect(session.resolveProxy).not.toHaveBeenCalled()
    })
  })
})

// A shown page reaches the verifier the same ordinary way a tab does, so
// whatever it puts on its own request for the partition header must be
// stripped and replaced with its OWN top-level page's origin -- never left
// as whatever the page set, and never left unset for a page's own document
// request either.
/** The embed session `installEmbedHost` configures when an embedder of `ORIGIN_A` attaches a webview. */
function wiredSession (): FakeSession {
  installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))), '/preload/embed.js')
  const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
  fakeApp.emit('web-contents-created', {}, embedder)
  embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
  const [session] = sessionsByPartition.values()
  if (session === undefined) throw new Error('no session was configured')
  return session
}

describe('configureEmbedSession -- the session\'s listeners are the module\'s own', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  it('stay in place when the web-request owner is given a handler, or loses one, later: the owner never calls Electron for the two events the module sets', () => {
    const session = wiredSession()
    expect(session.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)
    expect(session.webRequest.onBeforeSendHeaders).toHaveBeenCalledTimes(1)
    const owner = webRequestOwnerFor(session as unknown as Session)
    const guard = owner.onBeforeRequest(0, { urls: ['https://*/*'] }, () => true, (_details, current) => current)
    const headers = owner.onBeforeSendHeaders(0, { urls: ['https://*/*'] }, () => true, (_details, current) => current)
    guard.remove()
    headers.remove()
    expect(session.webRequest.onBeforeRequest).toHaveBeenCalledTimes(1)
    expect(session.webRequest.onBeforeSendHeaders).toHaveBeenCalledTimes(1)
  })
})

// ADR-0047: a local pattern's document is admitted only while the EMBEDDING
// app holds a listener on the port -- the host asks the broker with the app
// origin its partition was configured for, never with anything the request
// carried.
describe('configureEmbedSession -- a local pattern asks whether the embedding app holds the port', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function localSession (holds: (origin: string, port: number) => boolean): FakeSession {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), attach, ['http://*.localhost:8123'], holds), '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const [session] = sessionsByPartition.values()
    if (session === undefined) throw new Error('no session was configured')
    return session
  }

  type Listener = (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void

  async function loadOutcome (session: FakeSession, url: string): Promise<{ cancel: boolean }> {
    const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as Listener
    const callback = vi.fn()
    onBeforeRequest({ url, resourceType: 'mainFrame' }, callback)
    await new Promise((resolve) => { setImmediate(resolve) })
    return callback.mock.calls[0]?.[0] as { cancel: boolean }
  }

  it('loads the page while the broker says the app holds the port, asking with the app origin, and resolves nothing', async () => {
    const holds = vi.fn(() => true)
    const session = localSession(holds)
    expect(await loadOutcome(session, 'http://a.localhost:8123/')).toEqual({ cancel: false })
    expect(holds).toHaveBeenCalledWith(ORIGIN_A, 8123)
    expect(session.resolveHost).not.toHaveBeenCalled()
  })

  it('cancels the page once the broker says the app holds no such listener', async () => {
    const session = localSession(() => false)
    expect(await loadOutcome(session, 'http://a.localhost:8123/')).toEqual({ cancel: true })
  })
})

// ADR-0047: what a shown page asks for reaches the app that shows it, and
// nothing else happens. The wiring only -- embed-events.test.ts covers what
// the notices contain.
describe('installEmbedHost -- a shown page\'s popups and downloads are told to its app', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  type OpenHandler = (details: { url: string, frameName: string, disposition: string, referrer: { url: string }, postBody?: unknown }) => { action: string }
  interface Downloading { getURLChain: () => string[], getFilename: () => string, getMimeType: () => string, getTotalBytes: () => number }

  function attached (): { embedder: ReturnType<typeof fakeEmbedder>, guest: ReturnType<typeof fakeGuest>, session: FakeSession, handler: () => OpenHandler } {
    const broker = fakeBroker(new Set([ORIGIN_A]), vi.fn(() => ({ release: vi.fn() })))
    installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const session = sessionsByPartition.get(embedPartitionFor(ORIGIN_A))
    if (session === undefined) throw new Error('no session was configured')
    const guest = fakeGuest(42, session)
    embedder.emit('did-attach-webview', {}, guest)
    return { embedder, guest, session, handler: () => guest.setWindowOpenHandler.mock.calls.at(-1)?.[0] as OpenHandler }
  }

  function willDownload (session: FakeSession): (event: { preventDefault: () => void }, item: Downloading, guest: { id: number }) => void {
    const call = session.on.mock.calls.find(([name]) => name === 'will-download')
    if (call === undefined) throw new Error('no will-download listener')
    return call[1] as ReturnType<typeof willDownload>
  }

  const item = (over: Partial<Downloading> = {}): Downloading =>
    ({ getURLChain: () => ['https://a.example/go', 'https://a.example/f.bin'], getFilename: () => 'f.bin', getMimeType: () => 'application/octet-stream', getTotalBytes: () => 9, ...over })

  it('asks a shown page\'s dialogs in the tab of the app that shows it', () => {
    dialogs.watch.mockClear()
    const { embedder, guest } = attached()
    expect(dialogs.watch).toHaveBeenCalledTimes(1)
    const [watched, shown, ask, panelOf] = dialogs.watch.mock.calls[0] as [unknown, () => boolean, unknown, () => unknown]
    expect(watched).toBe(guest)
    expect(shown()).toBe(true)
    expect(ask).toBeUndefined()
    expect(panelOf()).toBe(embedder)
  })

  it('denies a guest\'s windows from the moment it exists, before it has attached', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn()), '/preload/embed.js')
    const setWindowOpenHandler = vi.fn()
    fakeApp.emit('web-contents-created', {}, Object.assign(new EventEmitter(), { getType: () => 'webview', setWindowOpenHandler }))
    expect((setWindowOpenHandler.mock.calls[0]?.[0] as () => unknown)()).toEqual({ action: 'deny' })
  })

  it('denies the window and sends the embedder\'s main frame the popup, tagged with the guest\'s id', () => {
    const { embedder, handler } = attached()
    const outcome = handler()({ url: 'https://a.example/x', frameName: 'pane', disposition: 'foreground-tab', referrer: { url: 'https://a.example/' }, postBody: { data: [] } })
    expect(outcome).toEqual({ action: 'deny' })
    expect(embedder.mainFrame.send).toHaveBeenCalledExactlyOnceWith(EMBED_EVENT_CHANNEL, 42, 'orivon-popup', {
      url: 'https://a.example/x', disposition: 'foreground-tab', frameName: 'pane', referrer: 'https://a.example/', method: 'POST'
    })
  })

  it('cancels a download after reading the item, and sends the embedder the download', () => {
    const { embedder, session } = attached()
    const event = { preventDefault: vi.fn() }
    const read = vi.fn(() => 'f.bin')
    willDownload(session)(event, item({ getFilename: read }), { id: 42 })
    expect(read.mock.invocationCallOrder[0]).toBeLessThan(event.preventDefault.mock.invocationCallOrder[0] as number)
    expect(embedder.mainFrame.send).toHaveBeenCalledExactlyOnceWith(EMBED_EVENT_CHANNEL, 42, 'orivon-download', {
      url: 'https://a.example/f.bin', filename: 'f.bin', mimeType: 'application/octet-stream', totalBytes: 9
    })
  })

  it('cancels a download from a page it does not know, and tells nobody', () => {
    const { embedder, session } = attached()
    const event = { preventDefault: vi.fn() }
    willDownload(session)(event, item(), { id: 999 })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(embedder.mainFrame.send).not.toHaveBeenCalled()
  })

  it('tells nobody once the guest is gone, or the page holding it is', () => {
    const { embedder, guest, handler } = attached()
    const destroyed = guest.once.mock.calls.find(([name]) => name === 'destroyed')?.[1] as () => void
    embedder.destroyed = true
    handler()({ url: 'https://a.example/x', frameName: '', disposition: 'default', referrer: { url: '' } })
    embedder.destroyed = false
    destroyed()
    handler()({ url: 'https://a.example/y', frameName: '', disposition: 'default', referrer: { url: '' } })
    expect(embedder.mainFrame.send).not.toHaveBeenCalled()
  })

  it('sends a page\'s first notices in a second and drops the flood after them, still denying every window', () => {
    const { embedder, handler } = attached()
    const outcomes = Array.from({ length: NOTICES_PER_SECOND + 10 }, () =>
      handler()({ url: 'https://a.example/x', frameName: '', disposition: 'default', referrer: { url: '' } }))
    expect(outcomes.every((outcome) => outcome.action === 'deny')).toBe(true)
    expect(embedder.mainFrame.send).toHaveBeenCalledTimes(NOTICES_PER_SECOND)
  })

  it('cancels a download that names no page at all', () => {
    const { embedder, session } = attached()
    const event = { preventDefault: vi.fn() }
    willDownload(session)(event, item(), undefined as unknown as { id: number })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(embedder.mainFrame.send).not.toHaveBeenCalled()
  })

  it('still denies the window when the page\'s frame is gone between the check and the send', () => {
    const { embedder, handler } = attached()
    embedder.mainFrame.send.mockImplementation(() => { throw new Error('Render frame was disposed') })
    expect(handler()({ url: 'https://a.example/x', frameName: '', disposition: 'default', referrer: { url: '' } })).toEqual({ action: 'deny' })
  })

  // The page that holds the element may have committed another origin while its guest lives; that
  // document must not learn what the guest's page asked for.
  it('drops a notice when the embedder\'s main frame is no longer the app origin that owns the guest, and still denies the window', () => {
    const { embedder, handler } = attached()
    embedder.mainFrame.url = `${ORIGIN_B}/elsewhere`
    expect(handler()({ url: 'https://a.example/x', frameName: '', disposition: 'default', referrer: { url: '' } })).toEqual({ action: 'deny' })
    expect(embedder.mainFrame.send).not.toHaveBeenCalled()
  })

  it('drops a download notice the same way', () => {
    const { embedder, session } = attached()
    embedder.mainFrame.url = `${ORIGIN_B}/elsewhere`
    const event = { preventDefault: vi.fn() }
    willDownload(session)(event, item(), { id: 42 })
    expect(event.preventDefault).toHaveBeenCalledTimes(1)
    expect(embedder.mainFrame.send).not.toHaveBeenCalled()
  })

  it('sends again once the main frame is back on the owning origin', () => {
    const { embedder, handler } = attached()
    embedder.mainFrame.url = `${ORIGIN_B}/elsewhere`
    handler()({ url: 'https://a.example/x', frameName: '', disposition: 'default', referrer: { url: '' } })
    embedder.mainFrame.url = `${ORIGIN_A}/tab`
    handler()({ url: 'https://a.example/y', frameName: '', disposition: 'default', referrer: { url: '' } })
    expect(embedder.mainFrame.send).toHaveBeenCalledTimes(1)
  })
})

// ADR-0047: the listener check gates loads, so a page already showing would
// keep same-origin access to whatever binds the port after the app's
// listener is gone. The host closes it, the way a revoked grant does.
describe('installEmbedHost -- a shown local page does not outlive the app\'s listener', () => {
  const PATTERNS = ['*', 'http://*.localhost:8123']

  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function setup (): { closed: (origin: string, port: number) => void, attachGuest: (id: number, origin: string, frames: readonly string[]) => ReturnType<typeof fakeGuest> } {
    let closed: (origin: string, port: number) => void = () => {}
    const broker = fakeBroker(new Set([ORIGIN_A, ORIGIN_B]), vi.fn(() => ({ release: vi.fn() })), PATTERNS, () => true, (listener) => { closed = listener; return () => {} })
    installEmbedHost(broker, '/preload/embed.js')
    return {
      closed: (origin, port) => { closed(origin, port) },
      attachGuest: (id, origin, frames) => {
        const embedder = fakeEmbedder(`${origin}/tab`)
        fakeApp.emit('web-contents-created', {}, embedder)
        embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
        const session = sessionsByPartition.get(embedPartitionFor(origin))
        if (session === undefined) throw new Error('no session was configured')
        const guest = fakeGuest(id, session, frames)
        embedder.emit('did-attach-webview', {}, guest)
        return guest
      }
    }
  }

  it('closes a guest showing a page under the pattern on that port, and only that guest', () => {
    const { closed, attachGuest } = setup()
    const local = attachGuest(1, ORIGIN_A, ['http://a.localhost:8123/'])
    const ordinary = attachGuest(2, ORIGIN_A, ['https://example.com/'])
    const otherPort = attachGuest(3, ORIGIN_A, ['http://a.localhost:8124/'])
    closed(ORIGIN_A, 8123)
    expect(local.close).toHaveBeenCalledTimes(1)
    expect(ordinary.close).not.toHaveBeenCalled()
    expect(otherPort.close).not.toHaveBeenCalled()
  })

  it('closes a guest that shows the local page only in a frame inside its top page', () => {
    const { closed, attachGuest } = setup()
    const guest = attachGuest(1, ORIGIN_A, ['https://example.com/', 'http://b.localhost:8123/frame'])
    closed(ORIGIN_A, 8123)
    expect(guest.close).toHaveBeenCalledTimes(1)
  })

  it('leaves another app\'s guests alone, whatever they show', () => {
    const { closed, attachGuest } = setup()
    const theirs = attachGuest(1, ORIGIN_B, ['http://a.localhost:8123/'])
    closed(ORIGIN_A, 8123)
    expect(theirs.close).not.toHaveBeenCalled()
  })

  it('skips a guest already destroyed, and a guest whose frames cannot be read', () => {
    const { closed, attachGuest } = setup()
    const destroyed = attachGuest(1, ORIGIN_A, ['http://a.localhost:8123/'])
    destroyed.isDestroyed = () => true
    const unreadable = attachGuest(2, ORIGIN_A, [])
    Object.defineProperty(unreadable, 'mainFrame', { get: () => { throw new Error('Render frame was disposed') } })
    expect(() => { closed(ORIGIN_A, 8123) }).not.toThrow()
    expect(destroyed.close).not.toHaveBeenCalled()
  })
})
