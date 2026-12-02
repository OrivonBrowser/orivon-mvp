// orivon.net for an integration that reaches the network: no pattern list, the address class decides, whatever the
// handshake binds. Everything runs against stub dials and resolvers; the real sockets are the e2e suite's.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { baseDeps, okSecureSocket, okSocket } from './index.test-helpers.js'
import { echoServer, recordedRoute } from './net-route.test-helpers.js'
import type { EchoServer } from './net-route.test-helpers.js'
import { createBroker } from '../index.js'
import { fail } from '../errors.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { LIMITS } from '../../contracts/index.js'
import type { LookupAddress } from '../../contracts/index.js'
import type { Route } from '../route/provider.js'

const PRINCIPAL = 'integration:https://node.example#btc'
const SIBLING = 'integration:https://node.example#ltc'
const PUBLIC = '93.184.216.34'

const servers: EchoServer[] = []
afterEach(async () => { while (servers.length > 0) await servers.pop()?.close() })

function brokerFor (deps: Partial<CreateBrokerOptions> = {}, holds: (principal: string) => boolean = () => true, allowLoopback = false): Broker {
  return createBroker(baseDeps({ resolve: async () => [PUBLIC], integrationEgress: { holds, ...(allowLoopback && { allowLoopback }) }, ...deps }))
}

describe('who may use the net path as an integration', () => {
  it('refuses a principal that holds no network grant, and one nobody told the broker about', async () => {
    const dial = vi.fn(async () => okSocket())
    for (const broker of [brokerFor({ dial }, () => false), createBroker(baseDeps({ dial }))]) {
      expect((await rejection(broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 }))).code).toBe('denied')
      expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 443 }))).code).toBe('denied')
      expect((await rejection(broker.net.lookup(PRINCIPAL, { hostname: 'node.example' }))).code).toBe('denied')
    }
    expect(dial).not.toHaveBeenCalled()
  })

  it('asks the holder on every call, so a grant taken away stops the next connect', async () => {
    let held = true
    const broker = brokerFor({}, () => held)
    await (await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })).close()
    held = false
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 }))).code).toBe('denied')
  })

  it('serves only the exact principal, and a sibling declaration does not hold what the first holds', async () => {
    const broker = brokerFor({}, (principal) => principal === PRINCIPAL)
    await (await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })).close()
    expect((await rejection(broker.net.connect(SIBLING, { host: PUBLIC, port: 8333 }))).code).toBe('denied')
    expect((await rejection(broker.net.connect('https://node.example', { host: PUBLIC, port: 8333 }))).code).toBe('denied')
  })

  it('treats a string that starts like a principal and is not one as a broker fault', async () => {
    const broker = brokerFor()
    for (const bad of ['integration:https://node.example', 'integration:https://node.example#BTC', 'integration:node.example#btc', 'integration:']) {
      expect((await rejection(broker.net.connect(bad, { host: PUBLIC, port: 8333 }))).code).toBe('internal')
    }
  })

  it('does not open a listener or a datagram socket for an integration in this build', async () => {
    const broker = brokerFor()
    expect((await rejection(broker.net.listen(PRINCIPAL, { port: 0 }))).code).toBe('internal')
    expect((await rejection(broker.net.listenSecure(PRINCIPAL, { port: 0 }))).code).toBe('internal')
    expect((await rejection(broker.net.udpBind(PRINCIPAL, { port: 0 }))).code).toBe('internal')
  })
})

describe('connect: public unicast on any port, nothing else', () => {
  it('dials the checked address of a literal on a port no grant would have named', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = brokerFor({ dial })

    const socket = await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 25 })

    expect(dial).toHaveBeenCalledWith([PUBLIC], 25, expect.any(AbortSignal))
    await socket.close()
  })

  it.each([
    ['loopback', '127.0.0.1'], ['the local network', '10.0.0.1'], ['a private name in the 192.168 range', '192.168.1.1'], ['link-local', '169.254.169.254'],
    ['a mapped private address', '[::ffff:192.168.1.1]'], ['multicast', '224.0.0.1'], ['unspecified', '0.0.0.0'], ['localhost', 'localhost']
  ])('refuses %s before it resolves or dials anything', async (_what, host) => {
    const dial = vi.fn(async () => okSocket())
    const resolve = vi.fn(async () => [PUBLIC])
    const broker = brokerFor({ dial, resolve })

    expect((await rejection(broker.net.connect(PRINCIPAL, { host, port: 80 }))).code).toBe('denied')

    expect(dial).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('refuses a name that resolves to the local network, with no dial', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = brokerFor({ dial, resolve: async () => ['192.168.1.1'] })
    const error = await rejection(broker.net.connect(PRINCIPAL, { host: 'router.example', port: 80 }))
    expect(error.code).toBe('unreachable')
    expect(dial).not.toHaveBeenCalled()
  })

  it('tells a name on the local network from a name that does not exist by nothing the integration can read', async () => {
    // The shape the browser's own resolver gives a name that does not exist (src/main/privacy/chromium-resolver.ts).
    const gone = fail('unreachable', 'could not resolve nas.lan', undefined, 'net::ERR_NAME_NOT_RESOLVED')
    const missing = (): Promise<never> => Promise.reject(gone)
    const dial = vi.fn(async () => okSocket())
    const dialSecure = vi.fn(async () => okSecureSocket())
    const attempts = {
      connect: async (broker: Broker) => await rejection(broker.net.connect(PRINCIPAL, { host: 'nas.lan', port: 80 })),
      connectSecure: async (broker: Broker) => await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'nas.lan', port: 443 })),
      lookup: async (broker: Broker) => await rejection(broker.net.lookup(PRINCIPAL, { hostname: 'nas.lan' }))
    }
    const seen = (error: { code: string, message: string, platformCode?: string | undefined }) => ({ code: error.code, message: error.message, platformCode: error.platformCode })
    for (const [name, attempt] of Object.entries(attempts)) {
      const local = brokerFor({ dial, dialSecure, resolve: async () => ['192.168.1.10'], resolveLookup: async () => [{ address: '192.168.1.10', family: 'IPv4' }] })
      const absent = brokerFor({ dial, dialSecure, resolve: missing, resolveLookup: missing })
      expect(seen(await attempt(local)), name).toEqual(seen(await attempt(absent)))
    }
    expect(dial).not.toHaveBeenCalled()
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('refuses a name whose answers mix public and private addresses, as a whole', async () => {
    const dial = vi.fn(async () => okSocket())
    for (const answers of [[PUBLIC, '10.0.0.5'], ['10.0.0.5', PUBLIC]]) {
      const broker = brokerFor({ dial, resolve: async () => answers })
      expect((await rejection(broker.net.connect(PRINCIPAL, { host: 'mixed.example', port: 80 }))).code).toBe('unreachable')
    }
    expect(dial).not.toHaveBeenCalled()
  })

  it('resolves once and dials the list it checked, so a name that answers private the second time is never asked again', async () => {
    const dial = vi.fn(async () => okSocket())
    const resolve = vi.fn<(host: string) => Promise<readonly string[]>>().mockResolvedValueOnce([PUBLIC]).mockResolvedValue(['192.168.1.1'])
    const broker = brokerFor({ dial, resolve })

    await (await broker.net.connect(PRINCIPAL, { host: 'rebind.example', port: 80 })).close()

    expect(resolve).toHaveBeenCalledTimes(1)
    expect(dial).toHaveBeenCalledWith([PUBLIC], 80, expect.any(AbortSignal))
  })

  it('refuses and destroys a connection whose adapter ended up at an address that is not reachable', async () => {
    const destroy = vi.fn()
    const broker = brokerFor({ dial: async () => okSocket({ remoteAddress: '192.168.1.1', destroy }) })

    expect((await rejection(broker.net.connect(PRINCIPAL, { host: 'rebind.example', port: 80 }))).code).toBe('denied')
    expect(destroy).toHaveBeenCalledWith('failed')
  })

  it('refuses with a system proxy configured and resolves nothing (T20)', async () => {
    const resolve = vi.fn(async () => [PUBLIC])
    const broker = brokerFor({ resolve, proxyConfigured: async () => true })
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: 'node.example', port: 80 }))).code).toBe('denied')
    expect(resolve).not.toHaveBeenCalled()
  })

  it('maps a resolver failure to unreachable and an empty resolution to unreachable', async () => {
    const broken = brokerFor({ resolve: async () => { throw Object.assign(new Error('nxdomain'), { code: 'ENOTFOUND' }) } })
    expect((await rejection(broken.net.connect(PRINCIPAL, { host: 'gone.example', port: 80 }))).code).toBe('unreachable')
    const empty = brokerFor({ resolve: async () => [] })
    expect((await rejection(empty.net.connect(PRINCIPAL, { host: 'gone.example', port: 80 }))).code).toBe('unreachable')
  })

  it('holds the default socket allowance, counted under the principal and not its site', async () => {
    const broker = brokerFor()
    const sockets: Array<Awaited<ReturnType<Broker['net']['connect']>>> = []
    for (let i = 0; i < LIMITS.defaultConcurrentSockets; i += 1) sockets.push(await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 }))

    expect((await rejection(broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 }))).code).toBe('limit')
    await (await broker.net.connect(SIBLING, { host: PUBLIC, port: 8333 })).close()
    for (const socket of sockets) await socket.close()
  })

  it('never reaches an own loopback port even with the test seam', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = brokerFor({ dial, ownLoopbackPort: (port) => port === 9999 }, () => true, true)
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 9999 }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
    await (await broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 9998 })).close()
  })
})

describe('the test seam adds this machine and nothing else', () => {
  it('reaches loopback and still refuses the local network and link-local addresses', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = brokerFor({ dial }, () => true, true)

    await (await broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 8080 })).close()
    expect(dial).toHaveBeenCalledWith(['127.0.0.1'], 8080, expect.any(AbortSignal))

    for (const host of ['10.0.0.1', '192.168.1.1', '169.254.169.254', '[::ffff:192.168.1.1]', '0.0.0.0']) {
      expect((await rejection(broker.net.connect(PRINCIPAL, { host, port: 8080 }))).code).toBe('denied')
    }
  })

  it('is off unless the test build sets it', async () => {
    const broker = brokerFor({}, () => true, false)
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 8080 }))).code).toBe('denied')
  })
})

describe('connectSecure: the same rule, whatever the handshake binds', () => {
  it('dials the checked addresses under the name, so the certificate identity stays the name', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor({ dialSecure })

    const socket = await broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 50_002 })

    expect(dialSecure).toHaveBeenCalledWith({ host: 'node.example', port: 50_002, addresses: [PUBLIC] }, {}, expect.any(AbortSignal))
    await socket.close()
  })

  it('refuses a name that a stub resolver points at the local network, before any dial', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor({ dialSecure, resolve: async () => ['192.168.1.1'] })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'router.example', port: 443 }))).code).toBe('unreachable')
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('does not take the name-bound path: a handshake that would bind the name changes nothing about the address check', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor({ dialSecure, resolve: async () => [PUBLIC, '10.0.0.5'] })
    for (const options of [{}, { servername: 'node.example' }, { servername: 'other.example' }, { rejectUnauthorized: false }]) {
      expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 443, ...options }))).code).toBe('unreachable')
    }
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it.each(['127.0.0.1', '10.0.0.1', '169.254.169.254', '[::ffff:192.168.1.1]', 'localhost'])('refuses %s by name or literal with no resolution', async (host) => {
    const resolve = vi.fn(async () => [PUBLIC])
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor({ resolve, dialSecure })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host, port: 443 }))).code).toBe('denied')
    expect(resolve).not.toHaveBeenCalled()
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('refuses and destroys a handshake that ended at an address that is not reachable', async () => {
    const destroy = vi.fn()
    const broker = brokerFor({ dialSecure: async () => okSecureSocket({ remoteAddress: '10.0.0.9', destroy }) })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 443 }))).code).toBe('denied')
    expect(destroy).toHaveBeenCalledWith('failed')
  })

  it('refuses with a system proxy configured and resolves nothing (T20)', async () => {
    const resolve = vi.fn(async () => [PUBLIC])
    const broker = brokerFor({ resolve, proxyConfigured: async () => true })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 443 }))).code).toBe('denied')
    expect(resolve).not.toHaveBeenCalled()
  })
})

describe('lookup', () => {
  it('answers the public addresses of a name, and refuses one that resolves only to the local network', async () => {
    const answer: readonly LookupAddress[] = [{ address: PUBLIC, family: 'IPv4' }, { address: '10.0.0.1', family: 'IPv4' }]
    const broker = brokerFor({ resolveLookup: async () => answer })
    expect(await broker.net.lookup(PRINCIPAL, { hostname: 'node.example' })).toEqual([{ address: PUBLIC, family: 'IPv4' }])
    const inside = brokerFor({ resolveLookup: async () => [{ address: '192.168.1.1', family: 'IPv4' }] })
    expect((await rejection(inside.net.lookup(PRINCIPAL, { hostname: 'router.example' }))).code).toBe('unreachable')
  })

  it('refuses the localhost names and, with a system proxy, any name (T20)', async () => {
    const resolveLookup = vi.fn(async () => [{ address: PUBLIC, family: 'IPv4' as const }])
    expect((await rejection(brokerFor({ resolveLookup }).net.lookup(PRINCIPAL, { hostname: 'app.localhost' }))).code).toBe('denied')
    expect((await rejection(brokerFor({ resolveLookup, proxyConfigured: async () => true }).net.lookup(PRINCIPAL, { hostname: 'node.example' }))).code).toBe('denied')
    expect(resolveLookup).not.toHaveBeenCalled()
  })
})

describe('under a route', () => {
  async function routedTo (route: Route, deps: Partial<CreateBrokerOptions> = {}): Promise<{ broker: Broker, noLocal: Record<string, ReturnType<typeof vi.fn>> }> {
    const noLocal = {
      resolve: vi.fn(async (): Promise<readonly string[]> => { throw new Error('resolved locally') }),
      resolveLookup: vi.fn(async (): Promise<readonly LookupAddress[]> => { throw new Error('looked up locally') }),
      dial: vi.fn(async () => { throw new Error('dialled directly') }),
      dialSecure: vi.fn(async () => { throw new Error('dialled directly') }),
      proxyConfigured: vi.fn(async () => true)
    }
    const broker = brokerFor({ ...noLocal, routeFor: (key) => key === PRINCIPAL ? route : undefined, ...deps })
    return { broker, noLocal }
  }

  it('hands the route the name unresolved and resolves, dials and probes nothing here', async () => {
    const echo = await echoServer()
    servers.push(echo)
    const { route, connects } = recordedRoute({ target: echo.port })
    const { broker, noLocal } = await routedTo(route)

    const socket = await broker.net.connect(PRINCIPAL, { host: 'node.example', port: 8333 })

    expect(connects).toEqual([{ host: 'node.example', port: 8333 }])
    for (const spy of Object.values(noLocal)) expect(spy).not.toHaveBeenCalled()
    await socket.close()
  })

  it('classifies a literal even under a route: the local network is refused there too', async () => {
    const { route, connects } = recordedRoute({ connect: async () => { throw new Error('reached the route') } })
    const { broker } = await routedTo(route)
    for (const host of ['10.0.0.1', '192.168.1.1', '169.254.169.254', '[::ffff:192.168.1.1]', '127.0.0.1', 'localhost']) {
      expect((await rejection(broker.net.connect(PRINCIPAL, { host, port: 80 }))).code).toBe('denied')
    }
    expect(connects).toEqual([])
  })

  it('carries a secure connection through the route as well, with no local resolution', async () => {
    const echo = await echoServer()
    servers.push(echo)
    const { route } = recordedRoute({ target: echo.port })
    const { broker, noLocal } = await routedTo(route)

    // The route reaches a plain echo server, so the handshake fails there: the point is that it was the route that was asked.
    const error = await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'node.example', port: 443, rejectUnauthorized: false }))

    expect(error.code).toBe('unreachable')
    expect(noLocal['resolve']).not.toHaveBeenCalled()
    expect(noLocal['dialSecure']).not.toHaveBeenCalled()
  })

  it('looks a name up through the route\'s own resolver only, and filters its answers', async () => {
    const { route, resolves } = recordedRoute({ resolve: async () => [{ address: PUBLIC, family: 'IPv4' }, { address: '192.168.1.1', family: 'IPv4' }] })
    const { broker, noLocal } = await routedTo(route)
    expect(await broker.net.lookup(PRINCIPAL, { hostname: 'node.example' })).toEqual([{ address: PUBLIC, family: 'IPv4' }])
    expect(resolves).toEqual(['node.example'])
    expect(noLocal['resolveLookup']).not.toHaveBeenCalled()
  })

  it('sends loopback direct under the test seam, as a routed site\'s loopback is', async () => {
    const dial = vi.fn(async () => okSocket())
    const { route, connects } = recordedRoute({ connect: async () => { throw new Error('reached the route') } })
    const broker = brokerFor({ dial, routeFor: () => route, proxyConfigured: async () => { throw new Error('probed') } }, () => true, true)

    await (await broker.net.connect(PRINCIPAL, { host: '127.0.0.1', port: 8080 })).close()

    expect(connects).toEqual([])
    expect(dial).toHaveBeenCalledWith(['127.0.0.1'], 8080, expect.any(AbortSignal))
  })
})

describe('revokeIntegrations: a change under a live socket ends it', () => {
  it('ends every socket of the principals it accepts with revoked, and lets the next connect start afresh', async () => {
    const broker = brokerFor()
    const first = await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })
    const sibling = await broker.net.connect(SIBLING, { host: PUBLIC, port: 8333 })

    await broker.revokeIntegrations((principal) => principal === PRINCIPAL)

    expect((await rejection(first.closed)).code).toBe('revoked')
    const kept = await Promise.race([sibling.closed.then(() => 'closed', () => 'closed'), new Promise<string>((resolve) => { setTimeout(() => { resolve('open') }, 20) })])
    expect(kept).toBe('open')
    const second = await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })
    expect(second.id).not.toBe(first.id)
    await second.close()
    await sibling.close()
  })

  it('ends all of them when nothing narrows it', async () => {
    const broker = brokerFor()
    const a = await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })
    const b = await broker.net.connect(SIBLING, { host: PUBLIC, port: 8333 })
    await broker.revokeIntegrations()
    expect((await rejection(a.closed)).code).toBe('revoked')
    expect((await rejection(b.closed)).code).toBe('revoked')
  })

  it('cancels a dial in flight and destroys what it produced', async () => {
    const destroy = vi.fn()
    let release: () => void = () => {}
    const dial = vi.fn(async () => { await new Promise<void>((resolve) => { release = resolve }); return okSocket({ destroy }) })
    const broker = brokerFor({ dial })

    const pending = broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })
    const settled = rejection(pending)
    await vi.waitFor(() => { expect(dial).toHaveBeenCalled() })
    await broker.revokeIntegrations()
    release()

    expect((await settled).code).toBe('revoked')
    await vi.waitFor(() => { expect(destroy).toHaveBeenCalledWith('revoked') })
  })

  it('touches no site: a socket of the offering origin is left as it was', async () => {
    const broker = brokerFor()
    broker.registerApp('https://node.example', { orivonApiVersion: 0, id: 'org.orivon.test', name: 'Site', version: '1.0.0', entry: '/index.html', capabilities: { net: { tcp: { connect: [`${PUBLIC}:8333`] } } } })
    await broker.grant('https://node.example', 'tcp.connect', [`${PUBLIC}:8333`])
    const site = await broker.net.connect('https://node.example', { host: PUBLIC, port: 8333 })
    await broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 8333 })

    await broker.revokeIntegrations()

    const state = await Promise.race([site.closed.then(() => 'closed', () => 'closed'), new Promise<string>((resolve) => { setTimeout(() => { resolve('open') }, 20) })])
    expect(state).toBe('open')
    await site.close()
  })
})
