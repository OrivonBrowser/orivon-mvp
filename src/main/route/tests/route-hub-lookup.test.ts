// A name looked up over a route that has no name resolution of its own (a SOCKS5 proxy has none) is asked of DNS-over-HTTPS through the route only for a network node. An app, or a
// website, whose person chose a tunnel for privacy has its lookup refused before anything is asked: it would otherwise tell a DNS-over-HTTPS server the person did not choose which names
// it looks up.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { registerAndGrant, routedBroker } from '../../../broker/tests/net-route.test-helpers.js'
import { APP as BROKER_APP } from '../../../broker/tests/index.test-helpers.js'
import type { RouteProvider } from '../../../broker/route/provider.js'
import type { RouteTarget } from '../../../broker/route/table.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const APP = 'https://app.example'
const WEBSITE = 'https://website.example'
const NODE = 'integration:https://node.example#btc'
const OTHER = 'integration:https://node.example#resolver'
const PROXY: RouteTarget = { host: '127.0.0.1', port: 9050 }
const ENDPOINTS = ['https://doh.test/dns-query']

const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

/** A hub whose whole browser is on a SOCKS5 proxy, whose providers have no `resolve` and fail every connection, and the connections they were asked for. */
function setup () {
  const connects: string[] = []
  const hub = createRouteHub({
    store: new RouteStore(null),
    targetOf: () => PROXY,
    defaultKind: () => 'socks5',
    everywhere: () => true,
    nodesFollow: () => true,
    lookupEndpoints: ENDPOINTS,
    isApp: (origin) => origin === APP,
    nodeHost: (principal) => principal === NODE,
    providerFor: (key) => ({ connect: async (host, port) => { connects.push(`${key} ${host}:${String(port)}`); throw new Error('the route carries nothing') } } satisfies RouteProvider)
  })
  hubs.push(hub)
  return { hub, connects }
}

/** What `broker.net.lookup` answers for the route `hub` gives `key`, with this computer's resolver and system proxy never to be asked. */
async function lookupOn (hub: RouteHub, key: string) {
  const deps = { resolveLookup: vi.fn(async () => { throw new Error('this computer\'s resolver was asked') }), proxyConfigured: vi.fn(async () => false) }
  const route = hub.routeFor(key)
  expect(route, `${key} is on the proxy`).toBeDefined()
  const broker = routedBroker(route, deps)
  await registerAndGrant(broker, { net: { tcp: { connect: ['*:*'] } } }, [['tcp.connect', ['*:*']]])
  const answer = await broker.net.lookup(BROKER_APP, { hostname: 'peer.test' }).then(() => undefined, (error: unknown) => error)
  expect(deps.resolveLookup, 'this computer\'s resolver').not.toHaveBeenCalled()
  expect(deps.proxyConfigured, 'this computer\'s proxy setting').not.toHaveBeenCalled()
  return answer
}

describe('a name looked up on a SOCKS5 route by a principal of the browser', () => {
  it('is refused to an app, with nothing asked of DNS-over-HTTPS or of the route', async () => {
    const { hub, connects } = setup()
    expect(await lookupOn(hub, APP)).toMatchObject({ code: 'denied' })
    expect(connects, 'no connection was made for the name').toEqual([])
  })

  it('is refused to a website, and to an integration that is not a network node', async () => {
    const { hub, connects } = setup()
    expect(await lookupOn(hub, WEBSITE)).toMatchObject({ code: 'denied' })
    expect(await lookupOn(hub, OTHER)).toMatchObject({ code: 'denied' })
    expect(connects, 'no connection was made for the names').toEqual([])
  })

  it('is asked of DNS-over-HTTPS through the route when the principal is a network node, the endpoint\'s name sent to the route unresolved', async () => {
    const { hub, connects } = setup()
    expect(await lookupOn(hub, NODE), 'the route failed the connection to the endpoint').not.toMatchObject({ code: 'denied' })
    expect(connects.length, 'the endpoint was dialled through the route').toBeGreaterThan(0)
    expect(new Set(connects.map((line) => line.split(' ')[1]))).toEqual(new Set(['doh.test:443']))
  })
})
