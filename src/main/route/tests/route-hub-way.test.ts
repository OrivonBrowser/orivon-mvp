// The route of a call by the way of the page that makes it (`PageWay`): a page in a tunnel's profile takes that tunnel whatever
// its origin has, and is never answered "no route".

import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { createRouteHub, PROXY_PROFILE_ORIGIN, profileOrigin, SHARED_ORIGIN } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import type { TunnelKind } from '../route-state.js'
import { RouteStore } from '../route-store.js'
import { tunnelTarget } from '../tunnel-targets.js'

const SITE = 'https://site.example'
const INSTALLED = 't-0123456789abcdef'
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }
const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

function setup (options: { targets?: Partial<Record<TunnelKind, RouteTarget>>, everywhere?: boolean } = {}) {
  const store = new RouteStore(null)
  const targets = options.targets ?? { [INSTALLED]: tunnelTarget(INSTALLED), socks5: PROXY }
  const hub = createRouteHub({
    store,
    targetOf: (kind) => targets[kind], defaultKind: () => 'socks5', isApp: () => false, everywhere: () => options.everywhere === true,
    providerFor: (key) => ({ connect: async () => { throw new Error(`through ${key}`) } })
  })
  hubs.push(hub)
  const reached = async (way?: string): Promise<string> => {
    const route = hub.routeFor(SITE, way)
    if (route === undefined) return 'direct'
    return await route.provider.connect('peer.example', 443, new AbortController().signal).then(() => 'connected', (error: Error) => error.message)
  }
  return { hub, store, reached }
}

describe('routeFor, for a page that calls', () => {
  it('takes the tunnel of the profile the page runs in, whatever entry its website has', async () => {
    const { store, reached } = setup()
    for (const entry of [undefined, 'off', 'socks5', INSTALLED] as const) {
      store.setEntry(SITE, entry)
      expect(await reached(INSTALLED), String(entry)).toBe(`through ${profileOrigin(INSTALLED)}`)
      expect(await reached('socks5'), String(entry)).toBe(`through ${PROXY_PROFILE_ORIGIN}`)
    }
  })

  it('leaves a page of the same website in another session on the website\'s own route: none, its tunnel, or the browser\'s', async () => {
    const plain = setup()
    expect([await plain.reached('own'), await plain.reached()]).toEqual(['direct', 'direct'])
    plain.store.setEntry(SITE, INSTALLED)
    expect(await plain.reached('own')).toBe(`through ${profileOrigin(INSTALLED)}`)
    expect(await setup({ everywhere: true }).reached('own')).toBe(`through ${SHARED_ORIGIN}`)
  })

  it('refuses, never goes direct, when the page\'s tunnel has no address or the page\'s way cannot be told', async () => {
    const { hub, reached } = setup({ targets: { [INSTALLED]: tunnelTarget(INSTALLED) } })
    for (const way of ['socks5', 'unknown', 'anything else']) {
      expect(await reached(way), way).toContain('no proxy')
      expect(hub.routeFor(SITE, way)?.provider.resolve, way).toBeUndefined()
      expect(hub.routeFor(SITE, way)?.provider.udp, way).toBeUndefined()
    }
  })

  it('names the tunnel its sockets leave by: the page\'s, or the website\'s own', () => {
    const { hub, store } = setup()
    expect([hub.socketKindOf(SITE, INSTALLED), hub.socketKindOf(SITE, 'unknown'), hub.socketKindOf(SITE)]).toEqual([INSTALLED, undefined, undefined])
    store.setEntry(SITE, 'socks5')
    expect([hub.socketKindOf(SITE, INSTALLED), hub.socketKindOf(SITE)]).toEqual([INSTALLED, 'socks5'])
  })

  it('says nothing of the host of an integration the website offers, which is no page', () => {
    const { hub } = setup()
    const principal = integrationPrincipal(SITE, 'reader') as string
    expect([hub.routeFor(principal, INSTALLED), hub.routeFor(principal, 'unknown'), hub.hostKindOf(principal)]).toEqual([undefined, undefined, undefined])
  })
})
