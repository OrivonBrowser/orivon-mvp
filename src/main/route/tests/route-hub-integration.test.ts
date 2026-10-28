// An integration's route: whether it is routed, and through which tunnel, is its offering origin's; who it is on that route
// is its own. A tunnel integration's own egress is the one case that leaves directly, and only for the exact principal.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { isolationCredentials } from '../../../broker/route/socks5.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { startSocks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import type { Socks5Fixture } from '../../../broker/route/tests/socks5-fixture.test-helpers.js'
import { integrationIdentityKey, integrationOf } from '../integration-identity.js'
import { createRouteHub, SHARED_ORIGIN } from '../route-hub.js'
import type { RouteHub, RouteHubOptions } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import type { TunnelKind } from '../route-state.js'

const SITE = 'https://node.example'
const OTHER_SITE = 'https://other.example'
const NODE = 'integration:https://node.example#btc'
const SIBLING = 'integration:https://node.example#ltc'
const FOREIGN = 'integration:https://other.example#btc'
const NYM_TARGET: RouteTarget = { host: 'nym.invalid', port: 0 }
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }

const hubs: RouteHub[] = []
const dirs: string[] = []
const proxies: Socks5Fixture[] = []
afterEach(async () => {
  for (const hub of hubs.splice(0)) await hub.dispose()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  for (const proxy of proxies.splice(0)) await proxy.close()
})

function identityOf (principal: string): string {
  const integration = integrationOf(principal)
  if (integration === undefined) throw new Error('not a principal')
  return integrationIdentityKey(integration)
}

function setup (extra: Partial<RouteHubOptions> = {}, proxy: RouteTarget | undefined = PROXY) {
  const store = new RouteStore(null)
  const built: Array<{ key: string, target: RouteTarget }> = []
  const hub = createRouteHub({
    store,
    targetOf: (kind) => kind === 'nym' ? NYM_TARGET : proxy,
    defaultKind: () => 'socks5',
    providerFor: (key, target) => {
      built.push({ key, target })
      return { connect: async () => { throw new Error(`fake provider for ${key}`) } } satisfies RouteProvider
    },
    ...extra
  })
  hubs.push(hub)
  return { store, hub, built }
}

describe('whether an integration is routed is its offering origin\'s answer', () => {
  it('goes direct while its site is not routed, and routed once its site is', () => {
    const { hub, store } = setup()
    expect(hub.routeFor(NODE)).toBeUndefined()

    store.setEntry(SITE, 'socks5')

    expect(hub.routeFor(NODE)).toBeDefined()
    expect(hub.routeFor(FOREIGN)).toBeUndefined()
  })

  it('takes the tunnel from the site\'s own entry: Nym for a site that picked Nym while the default is the proxy', () => {
    const { hub, store, built } = setup()
    store.setEntry(SITE, 'nym')

    hub.routeFor(NODE)

    expect(built.at(-1)?.target).toEqual(NYM_TARGET)
  })

  it('follows the browser-wide setting for a site with no entry, and stays direct for a site switched off', () => {
    const { hub, store } = setup({ everywhere: () => true })
    expect(hub.routeFor(NODE)).toBeDefined()
    store.setEntry(SITE, 'off')
    expect(hub.routeFor(NODE)).toBeUndefined()
  })

  it('refuses, never goes direct, when the site\'s tunnel has no address', async () => {
    const { hub, store } = setup({}, undefined)
    store.setEntry(SITE, 'socks5')

    const route = hub.routeFor(NODE)

    expect(route).toBeDefined()
    await expect(route?.provider.connect('x.test', 443, new AbortController().signal)).rejects.toThrow()
  })

  it('keeps the unreadable-list rule: every origin is in a tunnel, so is its integration', () => {
    const dir = mkdtempSync(join(tmpdir(), 'orivon-routes-hub-'))
    dirs.push(dir)
    const path = join(dir, 'routes.json')
    writeFileSync(path, '{ not json')
    const { hub } = setup({ store: new RouteStore(path) })

    expect(hub.unreadable()).toBe(true)
    expect(hub.routeFor(NODE)).toBeDefined()
    expect(hub.routeFor(FOREIGN)).toBeDefined()
  })

  it('does not read the principal as an origin: nothing the store holds for a look-alike key moves it', () => {
    const { hub, store } = setup({ everywhere: () => true })
    store.setEntry(NODE, 'off')
    expect(hub.routeFor(NODE)).toBeDefined()
  })
})

describe('who an integration is on its route', () => {
  it('signs in under a key of its own, apart from its site, the shared identity and a sibling declaration', () => {
    const { hub, store, built } = setup({ everywhere: () => true })
    store.setEntry(SITE, 'socks5')

    const node = hub.routeFor(NODE)
    const sibling = hub.routeFor(SIBLING)
    const foreign = hub.routeFor(FOREIGN)
    const site = hub.routeFor(SITE)
    const shared = hub.routeFor(SHARED_ORIGIN)

    expect(new Set([node, sibling, foreign, site, shared]).size).toBe(5)
    expect(built.map((one) => one.key).sort()).toEqual([identityOf(FOREIGN), identityOf(NODE), identityOf(SIBLING), SHARED_ORIGIN, SITE].sort())
    expect(hub.routeFor(NODE)).toBe(node)
  })

  it('files the integration of an installed app under the integration, not under the app\'s own identity', () => {
    const { hub, store, built } = setup({ isApp: (origin) => origin === SITE })
    store.setEntry(SITE, 'socks5')

    expect(hub.routeFor(NODE)).toBeDefined()

    expect(built.map((one) => one.key)).toEqual([identityOf(NODE)])
  })

  it('presents the SOCKS5 user name made from the isolation key, not the site\'s and not the shared identity\'s', async () => {
    const proxy = await startSocks5Fixture({ preferAuth: true, refuseUnmapped: true })
    proxies.push(proxy)
    const secret = new Uint8Array(32).fill(7)
    const hub = createRouteHub({ store: new RouteStore(null), targetOf: () => ({ host: proxy.host, port: proxy.port }), defaultKind: () => 'socks5', everywhere: () => true, isolationSecret: secret })
    hubs.push(hub)
    const userNames = async (key: string): Promise<string | undefined> => {
      const before = proxy.requests.length
      await hub.routeFor(key)?.provider.connect('node.example', 443, new AbortController().signal).catch(() => {})
      return proxy.requests[before]?.userId
    }

    const named = isolationCredentials(undefined, secret)
    const node = await userNames(NODE)
    const sibling = await userNames(SIBLING)
    const site = await userNames(SITE)
    const shared = await userNames(SHARED_ORIGIN)

    expect(node).toBe(named(identityOf(NODE)).userId)
    expect(node).toMatch(/^[0-9a-f]{32}$/)
    expect(new Set([node, sibling, site, shared]).size).toBe(4)
    expect(site).toBe(named(SITE).userId)
    expect(shared).toBe(named(SHARED_ORIGIN).userId)
  })
})

describe('a tunnel integration\'s own egress', () => {
  const tunnelling = (principal: string | undefined) => (kind: TunnelKind): string | undefined => kind === 'socks5' ? principal : undefined

  it('goes direct only for the exact principal that provides the tunnel its own route is', () => {
    const { hub, store } = setup({ activeTunnelPrincipal: tunnelling(NODE) })
    store.setEntry(SITE, 'socks5')

    expect(hub.routeFor(NODE)).toBeUndefined()
    expect(hub.routeFor(SIBLING)).toBeDefined()
  })

  it('does not exempt an integration of another site that merely claims to be a tunnel', () => {
    const { hub, store } = setup({ activeTunnelPrincipal: tunnelling(NODE) })
    store.setEntry(SITE, 'socks5')
    store.setEntry(OTHER_SITE, 'socks5')

    expect(hub.routeFor(FOREIGN)).toBeDefined()
  })

  it('does not exempt the tunnel while its own route is a different tunnel', () => {
    const { hub, store } = setup({ activeTunnelPrincipal: tunnelling(NODE) })
    store.setEntry(SITE, 'nym')

    expect(hub.routeFor(NODE)).toBeDefined()
  })

  it('leaves nothing direct while no tunnel is an integration', () => {
    const { hub, store } = setup()
    store.setEntry(SITE, 'socks5')
    expect(hub.routeFor(NODE)).toBeDefined()
    const { hub: asked, store: other } = setup({ activeTunnelPrincipal: () => undefined })
    other.setEntry(SITE, 'socks5')
    expect(asked.routeFor(NODE)).toBeDefined()
  })
})
