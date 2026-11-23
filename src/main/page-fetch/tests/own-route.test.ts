// Which callers `orivon.fetch` refuses for a route of their own, over the real route hub: the whole browser being on a tunnel makes every origin routed, and none of them has a route of its own for that.
import { afterEach, describe, expect, it } from 'vitest'
import { createRouteHub } from '../../route/route-hub.js'
import type { RouteHub } from '../../route/route-hub.js'
import { RouteStore } from '../../route/route-store.js'
import { hasRouteOfItsOwn } from '../own-route.js'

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
