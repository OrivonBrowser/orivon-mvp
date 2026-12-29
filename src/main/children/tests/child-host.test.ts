import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { ChildHostRoutes } from '../child-host.js'

// child-host.ts imports `session`/`WebContentsView` from 'electron' at module
// scope (as web-context-host.test.ts's own header explains for its file), so
// even a pure-logic test needs a fake session that genuinely tracks which
// schemes got `protocol.handle`d, keyed and reused by partition string like
// the real `session.fromPartition`.

interface FakeSession {
  readonly partition: string
  readonly protocol: {
    handle: ReturnType<typeof vi.fn>
    unhandle: ReturnType<typeof vi.fn>
    isProtocolHandled: ReturnType<typeof vi.fn>
    handled: Set<string>
    handlers: Map<string, (request: Request) => Promise<Response>>
  }
  setPermissionCheckHandler: ReturnType<typeof vi.fn>
  setPermissionRequestHandler: ReturnType<typeof vi.fn>
  setDevicePermissionHandler: ReturnType<typeof vi.fn>
  setProxy: ReturnType<typeof vi.fn>
  on: ReturnType<typeof vi.fn>
  removeAllListeners: ReturnType<typeof vi.fn>
  fetch: ReturnType<typeof vi.fn>
  clearData: ReturnType<typeof vi.fn>
}

function fakeSession (partition: string): FakeSession {
  const handled = new Set<string>()
  const handlers = new Map<string, (request: Request) => Promise<Response>>()
  return {
    partition,
    protocol: {
      handled,
      handlers,
      isProtocolHandled: vi.fn((scheme: string) => handled.has(scheme)),
      handle: vi.fn((scheme: string, handler: (request: Request) => Promise<Response>) => {
        if (handled.has(scheme)) throw new Error(`The scheme has been registered: ${scheme}`)
        handled.add(scheme)
        handlers.set(scheme, handler)
      }),
      unhandle: vi.fn((scheme: string) => { handled.delete(scheme) })
    },
    setPermissionCheckHandler: vi.fn(),
    setPermissionRequestHandler: vi.fn(),
    setDevicePermissionHandler: vi.fn(),
    setProxy: vi.fn(async () => {}),
    on: vi.fn(),
    removeAllListeners: vi.fn(),
    fetch: vi.fn(async () => new Response('app session response')),
    clearData: vi.fn(async () => {})
  }
}

function fakeWebContents (): Record<string, unknown> {
  return {
    setAudioMuted: vi.fn(),
    setWebRTCIPHandlingPolicy: vi.fn(),
    on: vi.fn(),
    loadURL: vi.fn(async () => {}),
    close: vi.fn(),
    isDestroyed: vi.fn(() => false),
    executeJavaScript: vi.fn(async () => 0),
    // The host's own preload reports ready immediately -- these tests are
    // about the session/document wiring, not the W2 readiness handshake
    // (child-host.test.ts's own tests for that live alongside it below).
    ipc: { once: vi.fn((_channel: string, cb: () => void) => { queueMicrotask(cb) }) }
  }
}

const { sessionsByPartition, lastWebContents, viewOptions } = vi.hoisted(() => ({
  viewOptions: { current: undefined as unknown },
  sessionsByPartition: new Map<string, unknown>(),
  lastWebContents: { current: undefined as unknown }
}))

vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn((partition: string) => {
      let s = sessionsByPartition.get(partition)
      if (s === undefined) {
        s = fakeSessionFactory(partition)
        sessionsByPartition.set(partition, s)
      }
      return s
    }),
    defaultSession: {}
  },
  WebContentsView: class {
    webContents: unknown
    constructor (options?: unknown) {
      viewOptions.current = options
      this.webContents = lastWebContents.current
    }
  }
}))

// Referenced from inside vi.mock's factory (hoisted above this file's own
// top-level imports), so this must be a hoisted `function` declaration, not
// a `const` arrow, and must not close over anything but the vi.hoisted state.
function fakeSessionFactory (partition: string): FakeSession {
  return fakeSession(partition)
}

vi.mock('../../../loader/electron/serve.js', () => ({ liveCspHeaderFor: vi.fn(async () => 'default-src \'self\'') }))

vi.mock('../../shell/lock-navigation.js', () => ({ lockNavigation: vi.fn() }))

const { createChildHostPool } = await import('../child-host.js')
const { wayOfPage } = await import('../../sessions/page-way.js')

/** A pool whose routes do nothing, but for what a test says. */
function poolOf (getBroker: () => Broker, routes: Partial<ChildHostRoutes> = {}): ReturnType<typeof createChildHostPool> {
  return createChildHostPool(getBroker, {
    prepare: async () => {},
    answerFor: (origin, way) => async () => new Response(`answered for ${origin} by ${way}`),
    routeNow: () => 'none',
    ...routes
  })
}

function stubBroker (manifest: { crossOriginIsolated?: boolean } | undefined = undefined): Broker {
  return { app: { manifest: vi.fn(async () => manifest), grants: vi.fn(async () => []) } } as unknown as Broker
}

beforeEach(() => {
  sessionsByPartition.clear()
  lastWebContents.current = fakeWebContents()
})

describe('createChildHostPool', () => {
  it('prepares the host session for the app\'s route before the host loads anything', async () => {
    const order: string[] = []
    const web = lastWebContents.current as { loadURL: ReturnType<typeof vi.fn> }
    web.loadURL.mockImplementation(async () => { order.push('load') })
    const pool = poolOf(() => stubBroker(), {
      prepare: async (origin, _way, hostSession) => {
        order.push(`prepare ${origin} ${(hostSession as unknown as FakeSession).partition}`)
        await Promise.resolve()
      }
    })

    await pool.getOrCreate('https://routed.example', 'own')

    expect(order).toHaveLength(2)
    expect(order[0]).toMatch(/^prepare https:\/\/routed\.example child-host-/)
    expect(order[1]).toBe('load')
  })

  it('builds the host with page dialogs disabled: nobody watches it, so a native box could never be answered', async () => {
    const pool = poolOf(() => stubBroker())
    await pool.getOrCreate('http://localhost:5173', 'own')
    expect(viewOptions.current).toMatchObject({ webPreferences: { disableDialogs: true, sandbox: true } })
  })

  it('answers no for every device on the host session, whatever a tab of the same origin was given', async () => {
    const pool = poolOf(() => stubBroker())
    await pool.getOrCreate('http://localhost:5173', 'own')
    const hostSession = [...sessionsByPartition.values()][0] as FakeSession
    const deviceHandler = hostSession.setDevicePermissionHandler.mock.calls.at(-1)?.[0] as (details: unknown) => boolean
    expect(deviceHandler({ deviceType: 'hid', origin: 'http://localhost:5173', device: {} })).toBe(false)
  })

  it('handles both http and https on the host session, with the same document handler, for an http: origin', async () => {
    const pool = poolOf(() => stubBroker())
    await pool.getOrCreate('http://localhost:5173', 'own')

    const hostSession = [...sessionsByPartition.values()][0] as FakeSession
    expect(hostSession.protocol.handled).toEqual(new Set(['https', 'http']))

    const documentUrl = 'http://localhost:5173/.well-known/orivon/child-host'
    const httpHandler = hostSession.protocol.handlers.get('http')
    expect(httpHandler).toBeDefined()
    const response = await httpHandler?.(new Request(documentUrl))
    expect(response?.headers.get('content-type')).toContain('text/html')
    expect(await response?.text()).toContain('<html>')
  })

  it('answers every request but its own document with what answers the children of its page, on both schemes', async () => {
    const pool = poolOf(() => stubBroker())
    await pool.getOrCreate('https://app.example', 'own')

    const hostSession = [...sessionsByPartition.values()][0] as FakeSession
    expect(hostSession.protocol.handled).toEqual(new Set(['https', 'http']))
    const other = await hostSession.protocol.handlers.get('https')?.(new Request('https://app.example/some/asset.js'))
    expect(await other?.text()).toBe('answered for https://app.example by own')
  })

  it('builds one host for each way the pages of a website leave, each in a session of its own that its way prepared', async () => {
    const prepared: string[] = []
    const pool = poolOf(() => stubBroker(), { prepare: async (origin, way, hostSession) => { prepared.push(`${origin} ${way} ${(hostSession as unknown as FakeSession).partition}`) } })
    await pool.getOrCreate('https://app.example', 'own')
    lastWebContents.current = fakeWebContents()
    await pool.getOrCreate('https://app.example', 'nym')
    await pool.getOrCreate('https://app.example', 'nym')

    expect(prepared).toHaveLength(2)
    expect(new Set(prepared.map((one) => one.split(' ')[2])).size).toBe(2)
    const tunnelled = sessionsByPartition.get(prepared[1]?.split(' ')[2] as string) as FakeSession
    expect(await (await tunnelled.protocol.handlers.get('https')?.(new Request('https://app.example/child.js')))?.text()).toBe('answered for https://app.example by nym')
  })

  it('says of a host that its calls leave as its page does', async () => {
    const pool = poolOf(() => stubBroker())
    const contents = lastWebContents.current as Parameters<typeof wayOfPage>[0]
    await pool.getOrCreate('https://app.example', 'socks5')
    expect(wayOfPage(contents, 'https://app.example')).toBe('socks5')
  })

  it('is not built when its session could not be pointed: nothing of a child would leave by the way it was promised', async () => {
    const contents = lastWebContents.current as { loadURL: ReturnType<typeof vi.fn> }
    const pool = poolOf(() => stubBroker(), { prepare: async () => { throw new Error('no front') } })
    await expect(pool.getOrCreate('https://app.example', 'nym')).rejects.toThrow('no front')
    expect(contents.loadURL).not.toHaveBeenCalled()
  })

  it('closes the hosts whose route is no longer the one they were built on, and no other', async () => {
    let route = 'none'
    const pool = poolOf(() => stubBroker(), { routeNow: (origin, way) => way === 'own' && origin === 'https://app.example' ? route : 'same' })
    const [direct, tunnelled, other] = [fakeWebContents(), fakeWebContents(), fakeWebContents()]
    lastWebContents.current = direct
    await pool.getOrCreate('https://app.example', 'own')
    lastWebContents.current = tunnelled
    await pool.getOrCreate('https://app.example', 'nym')
    lastWebContents.current = other
    await pool.getOrCreate('https://other.example', 'own')

    route = 'nym'
    await pool.closeRerouted()

    expect([direct, tunnelled, other].map((contents) => (contents.close as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 0, 0])
  })

  it('closes every host of an origin, whatever its way, when none is named', async () => {
    const pool = poolOf(() => stubBroker())
    const [direct, tunnelled, other] = [fakeWebContents(), fakeWebContents(), fakeWebContents()]
    lastWebContents.current = direct
    await pool.getOrCreate('https://app.example', 'own')
    lastWebContents.current = tunnelled
    await pool.getOrCreate('https://app.example', 'nym')
    lastWebContents.current = other
    await pool.getOrCreate('https://other.example', 'nym')

    await pool.close('https://app.example')

    expect([direct, tunnelled, other].map((contents) => (contents.close as ReturnType<typeof vi.fn>).mock.calls.length)).toEqual([1, 1, 0])
  })

  it('F2: a live grant change since the host was built closes it and rebuilds fresh for the next child', async () => {
    const grants = vi.fn(async () => [{ capability: 'net.connect', patterns: ['*'] }])
    const broker = { app: { manifest: vi.fn(async () => undefined), grants } } as unknown as Broker
    const pool = poolOf(() => broker)

    const first = fakeWebContents()
    lastWebContents.current = first
    await pool.getOrCreate('https://app.example', 'own')
    expect(first.close).not.toHaveBeenCalled()

    grants.mockResolvedValue([{ capability: 'net.connect', patterns: ['*', 'https://widened.example'] }])
    const second = fakeWebContents()
    lastWebContents.current = second
    await pool.getOrCreate('https://app.example', 'own')

    expect(first.close).toHaveBeenCalledOnce()
    expect(second.close).not.toHaveBeenCalled()
  })

  it('F2: no grant change reuses the same host, never closing it', async () => {
    const broker = stubBroker()
    const pool = poolOf(() => broker)

    const first = fakeWebContents()
    lastWebContents.current = first
    await pool.getOrCreate('https://app.example', 'own')
    lastWebContents.current = fakeWebContents() // would be used only if a NEW build happened
    await pool.getOrCreate('https://app.example', 'own')

    expect(first.close).not.toHaveBeenCalled()
  })

  it('N3: closing a host clears its session\'s web storage', async () => {
    const pool = poolOf(() => stubBroker())
    lastWebContents.current = fakeWebContents()
    await pool.getOrCreate('https://app.example', 'own')
    const hostSession = [...sessionsByPartition.values()][0] as FakeSession

    await pool.close('https://app.example')

    expect(hostSession.clearData).toHaveBeenCalledOnce()
  })

  it('waits for a renderer that is slow to start, however long, and fails once it dies', async () => {
    vi.useFakeTimers()
    try {
      const webContents = fakeWebContents()
      const heard = new Map<string, Array<(...args: unknown[]) => void>>()
      webContents.on = vi.fn((name: string, listener: (...args: unknown[]) => void) => { heard.set(name, [...heard.get(name) ?? [], listener]) })
      webContents.ipc = { once: vi.fn() }
      webContents.executeJavaScript = vi.fn(async () => await new Promise(() => {})) // answers nothing: it is busy
      lastWebContents.current = webContents
      const pool = poolOf(() => stubBroker())
      const settled = vi.fn()
      const attempt = pool.getOrCreate('https://app.example', 'own')
      attempt.then(settled, settled)
      await vi.advanceTimersByTimeAsync(300_000)
      expect(settled).not.toHaveBeenCalled()
      for (const listener of heard.get('render-process-gone') ?? []) listener({}, { reason: 'crashed', exitCode: 5 })
      await expect(attempt).rejects.toThrow(/died before it was ready/)
      expect(webContents.close).toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('W2: a build whose preload never reports ready fails, and closes the view', async () => {
    vi.useFakeTimers()
    try {
      const webContents = fakeWebContents()
      webContents.ipc = { once: vi.fn() } // never calls back -- the preload never got there
      lastWebContents.current = webContents
      const pool = poolOf(() => stubBroker())

      const attempt = pool.getOrCreate('https://app.example', 'own')
      const assertion = expect(attempt).rejects.toThrow(/never reported ready/)
      await vi.advanceTimersByTimeAsync(10_000)
      await assertion

      expect(webContents.close).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })

  it('F5: a build failure closes the view and does not leave a dead entry blocking a later attempt', async () => {
    // Any failure inside build() must behave the same way; loadURL rejecting
    // is the simplest one to drive directly.
    const failing = fakeWebContents()
    failing.loadURL = vi.fn(async () => { throw new Error('load failed') })
    lastWebContents.current = failing
    const pool = poolOf(() => stubBroker())

    await expect(pool.getOrCreate('https://app.example', 'own')).rejects.toThrow('load failed')
    expect(failing.close).toHaveBeenCalledOnce()

    // A later attempt is not stuck behind the failed one.
    const recovered = fakeWebContents()
    lastWebContents.current = recovered
    const host = await pool.getOrCreate('https://app.example', 'own')
    expect(host.origin).toBe('https://app.example')
    expect(recovered.close).not.toHaveBeenCalled()
  })

  it('a failed load leaves no readiness wait to reject later with nothing listening', async () => {
    vi.useFakeTimers()
    const unhandled = vi.fn()
    process.on('unhandledRejection', unhandled)
    try {
      const failing = fakeWebContents()
      failing.loadURL = vi.fn(async () => { throw new Error('load failed') })
      failing.ipc = { once: vi.fn() } // the closed host never reports ready
      lastWebContents.current = failing
      const pool = poolOf(() => stubBroker())
      await expect(pool.getOrCreate('https://app.example', 'own')).rejects.toThrow('load failed')
      await vi.advanceTimersByTimeAsync(10_000)
      vi.useRealTimers()
      await new Promise((resolve) => { setTimeout(resolve, 10) })
      expect(unhandled).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', unhandled)
      vi.useRealTimers()
    }
  })

  it('F5: postPagePort never throws when the host\'s frame is gone -- logs instead', async () => {
    const pool = poolOf(() => stubBroker())
    const contents = fakeWebContents()
    lastWebContents.current = contents
    const host = await pool.getOrCreate('https://app.example', 'own')

    contents.mainFrame = { postMessage: () => { throw new Error('frame is gone') } }

    expect(() => { host.postPagePort({} as never) }).not.toThrow()
  })
})

describe('createChildHostPool -- two pages asking while an outdated host is being closed', () => {
  it.each(['one after the other', 'at once'] as const)('builds one replacement, and it is the one that closeAll reaches (%s)', async (order) => {
    let grants: unknown[] = []
    const broker = { app: { manifest: vi.fn(async () => undefined), grants: vi.fn(async () => grants) } } as unknown as Broker
    const web = lastWebContents.current as { loadURL: ReturnType<typeof vi.fn>, close: ReturnType<typeof vi.fn> }
    const pool = poolOf(() => broker)
    const way = 'own' as const
    await pool.getOrCreate('https://app.example', way)

    grants = [{ capability: 'net.connect' }]
    let cleared!: () => void
    const hostSession = [...sessionsByPartition.values()][0] as FakeSession
    hostSession.clearData.mockImplementationOnce(async () => await new Promise<void>((resolve) => { cleared = resolve }))

    const first = pool.getOrCreate('https://app.example', way)
    if (order === 'one after the other') await vi.waitFor(() => { expect(hostSession.clearData).toHaveBeenCalled() })
    const second = pool.getOrCreate('https://app.example', way)
    await vi.waitFor(() => { expect(cleared).toBeDefined() })
    await new Promise((resolve) => setTimeout(resolve, 10))
    cleared()
    await Promise.all([first, second])

    expect(web.loadURL).toHaveBeenCalledTimes(2)
    await pool.closeAll()
    expect(web.close).toHaveBeenCalledTimes(2)
  })
})
