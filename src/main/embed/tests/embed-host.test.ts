import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'
import type { Broker } from '../../../broker/broker-contracts.js'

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
const { EMBED_EVENT_CHANNEL } = await import('../../channels.js')
const { embedPartitionFor } = await import('../embed-guard.js')
const { NOTICES_PER_SECOND } = await import('../embed-events.js')

/** An embedder WebContents: a real EventEmitter (embed-host.ts attaches `will-attach-webview`/`did-attach-webview` to it) with a mutable top-frame URL and a frame that records what is sent to it. */
function fakeEmbedder (url: string): EventEmitter & { mainFrame: { url: string, origin: string, send: ReturnType<typeof vi.fn> }, destroyed: boolean } {
  let opaque: string | undefined
  const mainFrame = {
    url,
    // As Chromium answers for an ordinary document; a test sets 'null' for a sandboxed one.
    get origin (): string { return opaque ?? new URL(mainFrame.url).origin },
    set origin (value: string) { opaque = value },
    send: vi.fn()
  }
  const embedder = Object.assign(new EventEmitter(), {
    destroyed: false,
    mainFrame,
    getType: () => 'window',
    isDestroyed: () => embedder.destroyed
  })
  return embedder
}

/** `session` is the guest's OWN Session object, the way Electron hands back whatever `webPreferences.partition` the attach actually used -- did-attach-webview reads origin from it, never from the embedder. */
function fakeGuest (id: number, session: FakeSession, frameUrls: ReadonlyArray<string | { url: string, origin: string }> = []): { id: number, session: FakeSession, isDestroyed: () => boolean, close: ReturnType<typeof vi.fn>, setWindowOpenHandler: ReturnType<typeof vi.fn>, once: ReturnType<typeof vi.fn>, on: ReturnType<typeof vi.fn>, mainFrame: { framesInSubtree: Array<{ url: string, origin?: string }> } } {
  return { id, session, isDestroyed: () => false, close: vi.fn(), setWindowOpenHandler: vi.fn(), once: vi.fn(), on: vi.fn(), mainFrame: { framesInSubtree: frameUrls.map((frame) => typeof frame === 'string' ? { url: frame } : frame) } }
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
const NO_ROUTE: GuestRoutes = { isRouted: () => false, wayOf: () => 'own', join: async () => {} }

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

  it('shows nothing in a document at the app\'s address that has no origin of its own', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn()), '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/upload`)
    embedder.mainFrame.origin = 'null'
    fakeApp.emit('web-contents-created', {}, embedder)
    const preventDefault = vi.fn()
    embedder.emit('will-attach-webview', { preventDefault }, {}, {})
    expect(preventDefault).toHaveBeenCalled()
    expect(sessionsByPartition.size).toBe(0)
  })

  it('shows nothing in a page whose way cannot be told', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn()), '/preload/embed.js', { ...NO_ROUTE, wayOf: () => 'unknown' })
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    const preventDefault = vi.fn()
    embedder.emit('will-attach-webview', { preventDefault }, {}, {})
    expect(preventDefault).toHaveBeenCalled()
    expect(sessionsByPartition.size).toBe(0)
  })

  describe('a website that shows pages from a tunnel\'s profile', () => {
    type Guard = (details: { url: string, resourceType: string }, callback: (answer: { cancel: boolean }) => void) => void
    const join = vi.fn(async (_tunnel: string, _session: unknown): Promise<void> => {})
    const guestsOf = (way: 'own' | 'nym' | 'socks5'): { session: FakeSession, ask: (url: string) => Promise<boolean>, headers: () => Record<string, string> } => {
      installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn(() => ({ release: vi.fn() }))), '/preload/embed.js', { isRouted: () => false, wayOf: () => way, join })
      const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
      fakeApp.emit('web-contents-created', {}, embedder)
      embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
      const session = sessionsByPartition.get(embedPartitionFor(ORIGIN_A, way === 'own' ? undefined : way)) as FakeSession
      const guard = session.webRequest.onBeforeRequest.mock.calls.at(-1)?.[0] as Guard
      const stamp = session.webRequest.onBeforeSendHeaders.mock.calls.at(-1)?.[1] as (details: object, callback: (answer: { requestHeaders: Record<string, string> }) => void) => void
      return {
        session,
        ask: async (url) => await new Promise((resolve) => { guard({ url, resourceType: 'mainFrame' }, ({ cancel }) => { resolve(!cancel) }) }),
        headers: () => { let sent: Record<string, string> = {}; stamp({ url: 'https://name.eth/', resourceType: 'mainFrame', requestHeaders: { 'X-Orivon-Route': 'socks5' } }, ({ requestHeaders }) => { sent = requestHeaders }); return sent }
      }
    }
    beforeEach(() => { join.mockReset(); join.mockImplementation(async () => {}) })

    it('shows them in a session of that tunnel, pointed before the first of them exists, apart from the one of its direct pages', () => {
      const { session } = guestsOf('nym')
      expect(join).toHaveBeenCalledExactlyOnceWith('nym', session)
      const direct = guestsOf('own').session
      expect(direct).not.toBe(session)
      expect(join).toHaveBeenCalledTimes(1)
    })

    it('looks no name of theirs up on this computer, and has the verifier read a name it serves through that tunnel', async () => {
      const { session, ask, headers } = guestsOf('nym')
      expect(await ask('https://named.example/')).toBe(true)
      expect(session.resolveHost).not.toHaveBeenCalled()
      expect(session.resolveProxy).not.toHaveBeenCalled()
      expect(headers()['x-orivon-route']).toBe('nym')
      expect(Object.keys(headers())).not.toContain('X-Orivon-Route')
      expect(guestsOf('own').headers()['x-orivon-route']).toBeUndefined()
    })

    it('loads nothing while the session cannot take the tunnel, and tries again with the next request', async () => {
      join.mockImplementationOnce(async () => { throw new Error('no front') }).mockImplementationOnce(async () => { throw new Error('still none') })
      const { ask } = guestsOf('socks5')
      expect(await ask('https://named.example/')).toBe(false)
      expect(await ask('https://named.example/')).toBe(true)
    })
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
describe('installEmbedHost -- what a shown page committed is judged too', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  it('closes a guest that committed a served document the grant does not show, and leaves the rest', () => {
    installEmbedHost(fakeBroker(new Set([ORIGIN_A]), vi.fn(() => ({ release: vi.fn() })), ['https://site.example']), '/preload/embed.js')
    const embedder = fakeEmbedder(`${ORIGIN_A}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const guest = fakeGuest(5, sessionsByPartition.get(embedPartitionFor(ORIGIN_A)) as FakeSession)
    embedder.emit('did-attach-webview', {}, guest)
    const committed = guest.on.mock.calls.find(([name]) => name === 'did-frame-navigate')?.[1] as (event: unknown, url: string, code: number) => void

    committed({}, 'https://site.example/page', 200)
    committed({}, 'chrome-error://chromewebdata/', -1)
    committed({}, 'about:blank', -1)
    expect(guest.close).not.toHaveBeenCalled()
    committed({}, 'https://other.example/', 200)
    expect(guest.close).toHaveBeenCalledTimes(1)
  })
})

describe('configureEmbedSession -- onBeforeRequest resolves through the guest session before admitting a "*" document', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function attachAndGetSession (appOrigin: string, routed = false): FakeSession {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([appOrigin]), attach)
    installEmbedHost(broker, '/preload/embed.js', { ...NO_ROUTE, isRouted: () => routed })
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

  describe('a name the verifier serves, behind a proxy the session would use', () => {
    async function request (session: FakeSession, url: string): Promise<ReturnType<typeof vi.fn>> {
      session.resolveHost.mockImplementation(async () => ({ endpoints: [{ address: '93.184.216.34', family: 'ipv4' }] }))
      const onBeforeRequest = session.webRequest.onBeforeRequest.mock.calls[0]?.[0] as
        (details: { url: string, resourceType: string }, callback: (r: { cancel: boolean }) => void) => void
      const callback = vi.fn()
      onBeforeRequest({ url, resourceType: 'mainFrame' }, callback)
      await new Promise((resolve) => { setImmediate(resolve) })
      return callback
    }

    it('is cancelled when the session would send it to a proxy', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      session.resolveProxy.mockImplementation(async () => 'PROXY 127.0.0.1:3128')
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: true })
    })

    it('goes ahead when the session would not use a proxy for it', async () => {
      const session = attachAndGetSession(ORIGIN_A)
      expect(await request(session, 'https://vitalik.eth/')).toHaveBeenCalledWith({ cancel: false })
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
describe('configureEmbedSession -- the verifier partition header is stripped and restamped', () => {
  beforeEach(() => {
    fakeApp.removeAllListeners()
    sessionsByPartition.clear()
  })

  function attachAndGetSession (appOrigin: string): FakeSession {
    const attach = vi.fn((_origin: string, _destroy: () => void) => ({ release: vi.fn() }))
    const broker = fakeBroker(new Set([appOrigin]), attach)
    installEmbedHost(broker, '/preload/embed.js')
    const embedder = fakeEmbedder(`${appOrigin}/tab`)
    fakeApp.emit('web-contents-created', {}, embedder)
    embedder.emit('will-attach-webview', { preventDefault: vi.fn() }, {}, {})
    const [session] = sessionsByPartition.values()
    if (session === undefined) throw new Error('no session was configured')
    return session
  }

  interface Details { url: string, resourceType: string, requestHeaders: Record<string, string>, frame: { top: { url: string } | null } | undefined }
  type Listener = (details: Details, callback: (r: { requestHeaders: Record<string, string> }) => void) => void

  it("stamps a top-level page's own request with its own origin, never with what it sent", () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
    const callback = vi.fn()
    onBeforeSendHeaders({
      url: 'https://shown.eth/',
      resourceType: 'mainFrame',
      requestHeaders: { 'x-orivon-partition': 'https://attacker.example' },
      frame: { top: { url: 'https://shown.eth/' } }
    }, callback)
    expect(callback).toHaveBeenCalledWith({ requestHeaders: { 'x-orivon-partition': 'https://shown.eth' } })
  })

  it('strips the header from a subframe request with no top frame to ask, rather than keeping what it sent', () => {
    const session = attachAndGetSession(ORIGIN_A)
    const onBeforeSendHeaders = session.webRequest.onBeforeSendHeaders.mock.calls[0]?.[1] as Listener
    const callback = vi.fn()
    onBeforeSendHeaders({
      url: 'https://shown.eth/frame',
      resourceType: 'subFrame',
      requestHeaders: { 'x-orivon-partition': 'https://attacker.example' },
      frame: undefined
    }, callback)
    expect(callback).toHaveBeenCalledWith({ requestHeaders: {} })
  })

  it('is scoped to the verifier-routed hosts, the same way the default session is', () => {
    const session = attachAndGetSession(ORIGIN_A)
    const [filter] = session.webRequest.onBeforeSendHeaders.mock.calls[0] as [{ urls: string[] }]
    expect(filter.urls).toEqual(expect.arrayContaining(['https://*.eth/*']))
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
    fakeApp.emit('web-contents-created', {}, Object.assign(new EventEmitter(), { getType: () => 'webview', setWindowOpenHandler, loadURL: vi.fn(), paste: vi.fn(), pasteAndMatchStyle: vi.fn(), sendInputEvent: vi.fn() }))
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

  function setup (): { closed: (origin: string, port: number) => void, attachGuest: (id: number, origin: string, frames: ReadonlyArray<string | { url: string, origin: string }>) => ReturnType<typeof fakeGuest> } {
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

  it('closes a guest whose page moved to an address of no site but still has the local page\'s origin', () => {
    const { closed, attachGuest } = setup()
    const blank = attachGuest(1, ORIGIN_A, [{ url: 'about:blank', origin: 'http://a.localhost:8123' }])
    const opaque = attachGuest(2, ORIGIN_A, [{ url: 'about:blank', origin: 'null' }])
    closed(ORIGIN_A, 8123)
    expect(blank.close).toHaveBeenCalledTimes(1)
    expect(opaque.close).not.toHaveBeenCalled()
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
