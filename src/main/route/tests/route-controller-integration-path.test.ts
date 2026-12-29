// What the name router's rows do to a routed session: it names no host of the integration path (those reach the front like any other and
// the front decides), and when the rows move, every connection of every session it points is closed so no idle one outlives the change.

import { afterEach, describe, expect, it } from 'vitest'
import { createRouteController } from '../route-controller.js'
import type { RouteSession } from '../route-controller.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

const APP = 'https://one.example'
const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

interface Fake extends RouteSession { readonly proxies: string[], readonly bypass: string[], readonly closed: { count: number } }
const fake = (): Fake => {
  const proxies: string[] = []
  const bypass: string[] = []
  const closed = { count: 0 }
  return { proxies, bypass, closed, setProxy: async (config) => { proxies.push(`${config.mode ?? ''}:${config.proxyRules ?? ''}`); bypass.push(config.proxyBypassRules ?? '') }, closeAllConnections: async () => { closed.count += 1 } }
}

function routedApp () {
  const store = new RouteStore(null)
  store.setEntry(APP, 'socks5')
  const hub = createRouteHub({ store, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => false, providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
  hubs.push(hub)
  const controller = createRouteController({ hub, broker: () => undefined, sessionFor: () => fake(), embedPartition: (origin) => `embed:${origin}`, allContents: () => [], onContentsCreated: () => {}, onLogin: () => {} })
  return { controller }
}

describe('a routed session, with hosts on the integration path', () => {
  it('names no host of the integration path in the setting, and never ends in DIRECT: those hosts reach the front like any other and the front decides', async () => {
    routeDomains('eth', 'fixturens')
    try {
      const { controller } = routedApp()
      const session = fake()

      await controller.prepare(APP, session)

      const setting = `${session.proxies.join(' ')} ${session.bypass.join(' ')}`
      for (const word of ['eth', 'fixturens', 'orivon', 'DIRECT']) expect(setting, word).not.toContain(word)
      expect(session.proxies.every((rule) => rule.startsWith('fixed_servers:http://127.0.0.1:'))).toBe(true)
    } finally {
      routeNothing()
    }
  })

  it('closes every connection of each session it points when the rows move, and a session that fails to close does not keep the others open', async () => {
    const { controller } = routedApp()
    const first = fake()
    const second = fake()
    await controller.prepare(APP, first)
    await controller.prepare(APP, second)
    ;(first as { closeAllConnections: () => Promise<void> }).closeAllConnections = async () => { throw new Error('closed already') }
    const before = second.closed.count

    await controller.closeConnections()

    expect(second.closed.count).toBe(before + 1)
  })
})
