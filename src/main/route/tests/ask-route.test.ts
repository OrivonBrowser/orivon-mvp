// The one mapping from a session to the route its front asks the name chain on, which the certificate check reads a host's decision under.

import { afterEach, describe, expect, it } from 'vitest'
import { askRouteOfSession } from '../ask-route.js'
import { createRouteController } from '../route-controller.js'
import type { RouteControllerDeps, RouteSession } from '../route-controller.js'
import { createRouteHub, NYM_PROFILE_ORIGIN, PROXY_PROFILE_ORIGIN } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const APP = 'https://app.example'
const SITE = 'https://site.example'

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

const fakeSession = (): RouteSession => ({ setProxy: async () => {}, closeAllConnections: async () => {} })
const closing = (): RouteSession & { readonly closed: { count: number } } => {
  const closed = { count: 0 }
  return { closed, setProxy: async () => {}, closeAllConnections: async () => { closed.count += 1 } }
}

describe('the route a session\'s front asks on', () => {
  const asks = { route: 'nym' as const }
  const hub = { isRouted: (origin: string) => origin !== APP, askRouteOf: (origin: string) => origin === NYM_PROFILE_ORIGIN ? asks : undefined }
  const session = fakeSession()

  it("is the route of the origin that prepared the session while that origin is routed", () => {
    expect(askRouteOfSession(session, new Map([[NYM_PROFILE_ORIGIN, new Map([[session, true]])]]), new Set(), hub)).toBe(asks)
  })

  it("is none for a routed origin whose front files no decision", () => {
    const routedApp = { ...hub, isRouted: () => true }
    expect(askRouteOfSession(session, new Map([[APP, new Map([[session, true]])]]), new Set(), routedApp)).toBeUndefined()
  })

  it("is the host's own road for the session of an origin that is not routed, which follows the system and the name front", () => {
    expect(askRouteOfSession(session, new Map([[APP, new Map([[session, true]])]]), new Set(), hub)).toEqual({ route: undefined })
  })

  it("is the host's own road for a session no origin prepared", () => {
    expect(askRouteOfSession(session, new Map(), new Set(), hub)).toEqual({ route: undefined })
  })

  it('is none for a temporary session, whose front refuses the hosts of the integration path', () => {
    expect(askRouteOfSession(session, new Map([[NYM_PROFILE_ORIGIN, new Map([[session, true]])]]), new Set([session]), hub)).toBeUndefined()
  })
})

describe('the route controller\'s answer', () => {
  function setup (options: { readonly everywhere?: boolean, readonly routed?: readonly string[] } = {}) {
    const store = new RouteStore(null)
    for (const origin of options.routed ?? []) store.setEntry(origin, 'socks5')
    const hub = createRouteHub({ store, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => options.everywhere === true, isApp: (origin) => origin === APP, providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
    hubs.push(hub)
    const deps: RouteControllerDeps = {
      hub,
      broker: () => ({ dropOrigin: async () => {} }),
      sessionFor: () => fakeSession(),
      embedPartition: (origin) => `embed:${origin}`,
      allContents: () => [],
      onContentsCreated: () => {},
      onLogin: () => {}
    }
    return { controller: createRouteController(deps), hub, store }
  }

  it("asks on the host's own road for a session of the shared identity, though the whole browser is on a tunnel and tunnelOf names it", async () => {
    const { controller } = setup({ everywhere: true })
    const session = fakeSession()

    controller.adopt(session)
    await controller.settled()

    expect(controller.tunnelOf(session)).toBe('socks5')
    expect(controller.askRouteOf(session)).toEqual({ route: undefined })
  })

  it("asks on the tunnel of a tunnel profile's session", async () => {
    const { controller } = setup()
    const nym = fakeSession()
    const proxy = fakeSession()

    await controller.prepareSite(NYM_PROFILE_ORIGIN, nym)
    await controller.prepareSite(PROXY_PROFILE_ORIGIN, proxy)

    expect(controller.askRouteOf(nym)).toEqual({ route: 'nym' })
    expect(controller.askRouteOf(proxy)).toEqual({ route: 'socks5' })
  })

  it("files no route for a routed app's session, and the host's own road once the app is not routed", async () => {
    const routed = setup({ routed: [APP] })
    const session = fakeSession()
    await routed.controller.prepare(APP, session)
    expect(routed.controller.tunnelOf(session)).toBe('socks5')
    expect(routed.controller.askRouteOf(session)).toBeUndefined()

    const plain = setup()
    const other = fakeSession()
    await plain.controller.prepare(APP, other)
    expect(plain.controller.askRouteOf(other)).toEqual({ route: undefined })
  })

  it("asks on the host's own road for a session of a website that follows the browser", async () => {
    const { controller } = setup()
    const session = fakeSession()

    await controller.prepare(SITE, session)

    expect(controller.askRouteOf(session)).toEqual({ route: undefined })
  })

  it('says none for a temporary session', async () => {
    const { controller } = setup()
    const session = fakeSession()

    await controller.prepareTemporary(session, { port: 40000, username: 'u', secret: 's' }, 'nym')

    expect(controller.askRouteOf(session)).toBeUndefined()
  })

  it('follows the session\'s origin when the person routes it, without the session being prepared again', async () => {
    const { controller, store } = setup()
    const session = fakeSession()
    await controller.prepare(APP, session)
    expect(controller.askRouteOf(session)).toEqual({ route: undefined })

    store.setEntry(APP, 'socks5')
    await controller.settled()

    expect(controller.askRouteOf(session)).toBeUndefined()
  })

  describe('closing the connections of one route', () => {
    it("closes the sessions whose front asks on that route and no other: the host's own road, or one tunnel profile", async () => {
      const { controller } = setup()
      const own = closing()
      const site = closing()
      const nym = closing()
      const proxy = closing()
      controller.adopt(own)
      await controller.prepare(SITE, site)
      await controller.prepareSite(NYM_PROFILE_ORIGIN, nym)
      await controller.prepareSite(PROXY_PROFILE_ORIGIN, proxy)

      await controller.closeConnectionsOn('nym')
      expect([own, site, nym, proxy].map((session) => session.closed.count)).toEqual([0, 0, 1, 0])

      await controller.closeConnectionsOn(undefined)
      expect([own, site, nym, proxy].map((session) => session.closed.count)).toEqual([1, 1, 1, 0])
    })

    it("leaves a routed app's session and a temporary session alone: their fronts file no decision", async () => {
      const { controller } = setup({ routed: [APP] })
      const app = closing()
      const temporary = closing()
      await controller.prepare(APP, app)
      await controller.prepareTemporary(temporary, { port: 40000, username: 'u', secret: 's' }, 'nym')

      await controller.closeConnectionsOn(undefined)
      await controller.closeConnectionsOn('nym')
      await controller.closeConnectionsOn('socks5')

      expect(app.closed.count + temporary.closed.count).toBe(0)
    })

    it('does not let a session that fails to close keep the others open', async () => {
      const { controller } = setup()
      const broken = closing()
      const second = closing()
      ;(broken as { closeAllConnections: () => Promise<void> }).closeAllConnections = async () => { throw new Error('closed already') }
      await controller.prepare(SITE, broken)
      await controller.prepare(`${SITE}/other`, second)

      await controller.closeConnectionsOn(undefined)

      expect(second.closed.count).toBe(1)
    })
  })
})
