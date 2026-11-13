// orivon.net for an integration held to named servers (a protocol's declared `net`): `connectSecure` reaches the exact host and port it was named,
// over the same address rule as any integration, and nothing else is open to it. Stub dials and resolvers; the real sockets are the e2e suite's.

import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { baseDeps, okSecureSocket, okSocket } from './index.test-helpers.js'
import { recordedRoute } from './net-route.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'

const PRINCIPAL = 'integration:https://proto.example#web3'
const NODE = 'integration:https://node.example#btc'
const PUBLIC = '93.184.216.34'
const SERVER = 'rpc.mainnet.ethstorage.io'

function brokerFor (servers: (principal: string) => readonly string[] | undefined, deps: Partial<CreateBrokerOptions> = {}, allowLoopback = false): Broker {
  return createBroker(baseDeps({ resolve: async () => [PUBLIC], integrationEgress: { holds: () => true, servers, ...(allowLoopback && { allowLoopback }) }, ...deps }))
}

const only = (...servers: string[]) => (principal: string): readonly string[] | undefined => principal === PRINCIPAL ? servers : undefined

describe('connectSecure to the servers an integration is held to', () => {
  it('dials a named server on its port, under its name', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor(only(`${SERVER}:9545`), { dialSecure })

    await (await broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 })).close()

    expect(dialSecure).toHaveBeenCalledWith({ host: SERVER, port: 9545, addresses: [PUBLIC] }, {}, expect.any(AbortSignal))
  })

  it('matches the host as it is written in lower case, and no other host, port or address', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const resolve = vi.fn(async () => [PUBLIC])
    const broker = brokerFor(only(`${SERVER}:9545`), { dialSecure, resolve })
    await (await broker.net.connectSecure(PRINCIPAL, { host: SERVER.toUpperCase(), port: 9545 })).close()
    dialSecure.mockClear()
    resolve.mockClear()
    const refused: Array<[string, number]> = [[SERVER, 443], [SERVER, 9546], ['other.example', 9545], [`x.${SERVER}`, 9545], [PUBLIC, 9545], ['localhost', 9545], ['127.0.0.1', 9545]]
    for (const [host, port] of refused) expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host, port }))).code, `${host}:${String(port)}`).toBe('denied')
    expect(dialSecure).not.toHaveBeenCalled()
    expect(resolve).not.toHaveBeenCalled()
  })

  it('holds a name that resolves to the local network to the same rule as every integration', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor(only(`${SERVER}:9545`), { dialSecure, resolve: async () => ['192.168.1.1'] })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 }))).code).toBe('unreachable')
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('reaches this machine under the test seam only for a name it was held to, never for another', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor(only(`${SERVER}:9545`), { dialSecure, resolve: async () => ['127.0.0.1'] }, true)
    await (await broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 })).close()
    expect(dialSecure).toHaveBeenCalledWith({ host: SERVER, port: 9545, addresses: ['127.0.0.1'] }, {}, expect.any(AbortSignal))
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: '127.0.0.1', port: 9545 }))).code).toBe('denied')
  })

  it('is asked on every call, so a server switched off stops the next connect and one switched on opens', async () => {
    let held: readonly string[] = [`${SERVER}:9545`]
    const broker = brokerFor(() => held)
    await (await broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 })).close()
    held = ['other.example:443']
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 }))).code).toBe('denied')
    await (await broker.net.connectSecure(PRINCIPAL, { host: 'other.example', port: 443 })).close()
  })

  it('holds a call under a route to the same names, and hands the route nothing it was not named for', async () => {
    const { route, connects } = recordedRoute({ connect: async () => { throw new Error('reached the route') } })
    const broker = brokerFor(only(`${SERVER}:9545`), { routeFor: () => route })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: 'other.example', port: 9545 }))).code).toBe('denied')
    expect(connects).toEqual([])
  })
})

describe('what else an integration held to named servers cannot do', () => {
  it('opens no plain socket and looks no name up, whatever the name', async () => {
    const dial = vi.fn(async () => okSocket())
    const resolveLookup = vi.fn(async () => [{ address: PUBLIC, family: 'IPv4' as const }])
    const broker = brokerFor(only(`${SERVER}:9545`), { dial, resolveLookup })
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: SERVER, port: 9545 }))).code).toBe('denied')
    expect((await rejection(broker.net.connect(PRINCIPAL, { host: PUBLIC, port: 9545 }))).code).toBe('denied')
    expect((await rejection(broker.net.lookup(PRINCIPAL, { hostname: SERVER }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
    expect(resolveLookup).not.toHaveBeenCalled()
  })

  it('leaves an integration with no named servers the reach of its type, and another integration none of this one\'s', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const dial = vi.fn(async () => okSocket())
    const broker = brokerFor(only(`${SERVER}:9545`), { dialSecure, dial })
    await (await broker.net.connectSecure(NODE, { host: 'anything.example', port: 50_002 })).close()
    await (await broker.net.connect(NODE, { host: PUBLIC, port: 8333 })).close()
    expect(dialSecure).toHaveBeenCalledTimes(1)
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it('refuses every call of a holder that holds an empty list: no server is no reach', async () => {
    const dialSecure = vi.fn(async () => okSecureSocket())
    const broker = brokerFor(only(), { dialSecure })
    expect((await rejection(broker.net.connectSecure(PRINCIPAL, { host: SERVER, port: 9545 }))).code).toBe('denied')
    expect(dialSecure).not.toHaveBeenCalled()
  })
})
