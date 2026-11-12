// The name front's listener: a proxy challenge from its port, and from nothing else, is answered with its credentials; a front of the hub
// and the name relay's listener are asked first, so a port they hold is never answered as the name front's.

import { afterEach, describe, expect, it, vi } from 'vitest'
import type { NameRelayLink } from '../name-relay/relay-link.js'
import { createRouteController } from '../route-controller.js'
import type { RouteLoginListener } from '../route-controller.js'
import { createRouteHub } from '../route-hub.js'
import type { RouteHub } from '../route-hub.js'
import { RouteStore } from '../route-store.js'

const APP = 'https://one.example'
const FRONT_PORT = 4646
const hubs: RouteHub[] = []
afterEach(async () => { for (const hub of hubs.splice(0)) await hub.dispose() })

const nameFront: NameRelayLink['credentials'] = (info) => info.isProxy && info.host === '127.0.0.1' && info.port === FRONT_PORT ? { username: 'orivon', password: 'front-secret' } : undefined

function setup (options: { nameFront?: boolean } = {}) {
  const store = new RouteStore(null)
  store.setEntry(APP, 'socks5')
  const hub = createRouteHub({ store, targetOf: () => ({ host: '127.0.0.1', port: 9050 }), defaultKind: () => 'socks5', everywhere: () => false, isApp: (origin) => origin === APP, providerFor: () => ({ connect: async () => { throw new Error('unused') } }) })
  hubs.push(hub)
  const logins: RouteLoginListener[] = []
  const controller = createRouteController({
    hub,
    broker: () => ({ dropOrigin: async () => {} }),
    sessionFor: () => ({ setProxy: async () => {}, closeAllConnections: async () => {} }),
    embedPartition: (origin) => `embed:${origin}`,
    allContents: () => [],
    onContentsCreated: () => {},
    onLogin: (listener) => { logins.push(listener) },
    sharedBypass: () => '',
    setAppProxy: async () => {},
    ...(options.nameFront === false ? {} : { nameFront })
  })
  return { controller, hub, logins }
}

describe('a proxy challenge from the name front\'s listener', () => {
  it('is answered with the front\'s credentials, for its port on loopback alone', () => {
    const { controller } = setup()
    expect(controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port: FRONT_PORT })).toEqual({ username: 'orivon', password: 'front-secret' })
    expect(controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port: FRONT_PORT + 1 })).toBeUndefined()
    expect(controller.challengeCredentials({ isProxy: true, host: 'proxy.example', port: FRONT_PORT })).toBeUndefined()
    expect(controller.challengeCredentials({ isProxy: false, host: '127.0.0.1', port: FRONT_PORT })).toBeUndefined()
  })

  it('is left to the person when the controller was given no name front', () => {
    const { controller } = setup({ nameFront: false })
    expect(controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port: FRONT_PORT })).toBeUndefined()
  })

  it('is signed in to by the application\'s login event, and nothing else is', () => {
    const { logins } = setup()
    const listener = logins[0] as RouteLoginListener
    const prevented = vi.fn()
    const signedIn = vi.fn()
    listener({ preventDefault: prevented }, { isProxy: true, host: '127.0.0.1', port: FRONT_PORT }, signedIn)
    expect(prevented).toHaveBeenCalledOnce()
    expect(signedIn).toHaveBeenCalledWith('orivon', 'front-secret')

    const left = vi.fn()
    listener({ preventDefault: left }, { isProxy: true, host: 'proxy.example', port: 3128 }, vi.fn())
    expect(left).not.toHaveBeenCalled()
  })

  it('is answered as a front of the hub when the hub holds the port, which it asks first', async () => {
    const { controller, hub } = setup()
    const front = await hub.front(APP)
    expect(controller.challengeCredentials({ isProxy: true, host: '127.0.0.1', port: front.port })).toEqual({ username: front.username, password: front.secret })
  })
})
