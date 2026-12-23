// Which callers `orivon.fetch` refuses for a route of their own, over the real route hub: the whole browser being on a tunnel makes every origin routed, and none of them has a route of its own for that.
import { afterEach, describe, expect, it } from 'vitest'
import { createRouteHub } from '../../route/route-hub.js'
import type { RouteHub } from '../../route/route-hub.js'
import { RouteStore } from '../../route/route-store.js'
import { hasRouteOfItsOwn, isOffItsRoute, isOutsideTunnelOfPage } from '../own-route.js'

const SITE = 'https://site.example'
const OTHER_SITE = 'https://other.example'
const APP = 'https://app.example'
const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

function setup (everywhere: boolean) {
  const store = new RouteStore(null)
  const hub = createRouteHub({ store, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => everywhere, isApp: (origin) => origin === APP })
  hubs.push(hub)
  return { store, hub }
}

describe('a caller with a route of its own', () => {
  it('is not a website that is routed only because the whole browser is, though the hub calls it routed', () => {
    const { hub } = setup(true)
    expect(hub.isRouted(SITE)).toBe(true)
    expect(hasRouteOfItsOwn(hub, SITE)).toBe(false)
    expect(hasRouteOfItsOwn(hub, 'file:///home/person/page.html')).toBe(false)
  })

  it('is a website with a tunnel entry of its own, whether or not the whole browser is on a tunnel', () => {
    for (const everywhere of [true, false]) {
      const { hub, store } = setup(everywhere)
      store.setEntry(SITE, 'nym')
      store.setEntry(OTHER_SITE, 'socks5')
      expect(hasRouteOfItsOwn(hub, SITE), `nym, everywhere ${String(everywhere)}`).toBe(true)
      expect(hasRouteOfItsOwn(hub, OTHER_SITE), `socks5, everywhere ${String(everywhere)}`).toBe(true)
    }
  })

  it('is not a website set to go direct while the whole browser is on a tunnel', () => {
    const { hub, store } = setup(true)
    store.setEntry(SITE, 'off')
    expect(hub.isRouted(SITE)).toBe(false)
    expect(hasRouteOfItsOwn(hub, SITE)).toBe(false)
  })

  it('is an app that is routed, by an entry of its own or by the whole browser, and not one that is not', () => {
    const own = setup(false)
    expect(hasRouteOfItsOwn(own.hub, APP)).toBe(false)
    own.store.setEntry(APP, 'socks5')
    expect(hasRouteOfItsOwn(own.hub, APP)).toBe(true)
    const everywhere = setup(true)
    expect(hasRouteOfItsOwn(everywhere.hub, APP)).toBe(true)
    everywhere.store.setEntry(APP, 'off')
    expect(hasRouteOfItsOwn(everywhere.hub, APP)).toBe(false)
  })
})

describe('an installed app whose session is not pointed at its front', () => {
  it('is one that is routed, by an entry of its own or by the whole browser, and whose session the controller does not say leaves by a tunnel', () => {
    const own = setup(false)
    own.store.setEntry(APP, 'socks5')
    expect(isOffItsRoute(own.hub, APP, () => false)).toBe(true)
    expect(isOffItsRoute(own.hub, APP, () => true)).toBe(false)
    const everywhere = setup(true)
    expect(isOffItsRoute(everywhere.hub, APP, () => false)).toBe(true)
  })

  it('is not an app that is not routed, which follows the system as its tab does, nor a website, whose session is the shared one or a profile\'s', () => {
    const own = setup(false)
    expect(isOffItsRoute(own.hub, APP, () => false)).toBe(false)
    const everywhere = setup(true)
    everywhere.store.setEntry(APP, 'off')
    expect(isOffItsRoute(everywhere.hub, APP, () => false)).toBe(false)
    expect(isOffItsRoute(everywhere.hub, SITE, () => false)).toBe(false)
  })

  it('does not ask whether the session is pointed for an origin that cannot be off its route', () => {
    const { hub } = setup(false)
    const asked: string[] = []
    expect(isOffItsRoute(hub, APP, () => { asked.push('app'); return false })).toBe(false)
    expect(isOffItsRoute(hub, SITE, () => { asked.push('site'); return false })).toBe(false)
    expect(asked).toEqual([])
  })
})

describe('isOutsideTunnelOfPage', () => {
  const direct = () => false

  it('is an installed app\'s own session, the shared one or the direct profile\'s, for a page in a tunnel, until that session leaves by a front', () => {
    for (const partition of ['persist:orivon-app-1', undefined, 'persist:direct-profile']) {
      expect(isOutsideTunnelOfPage('socks5', partition, APP, direct), String(partition)).toBe(true)
      expect(isOutsideTunnelOfPage('socks5', partition, APP, () => true), String(partition)).toBe(false)
    }
  })

  it('is no profile of a tunnel, no address of this computer, and nothing at all for a page in no tunnel', () => {
    expect(isOutsideTunnelOfPage('socks5', 'persist:proxy-profile', SITE, direct)).toBe(false)
    expect(isOutsideTunnelOfPage('socks5', 'proxy-profile-memory', SITE, direct)).toBe(false)
    expect(isOutsideTunnelOfPage('socks5', undefined, 'http://127.0.0.1:8080', direct)).toBe(false)
    expect(isOutsideTunnelOfPage(undefined, 'persist:orivon-app-1', APP, direct)).toBe(false)
  })
})
