import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedServer, okUdpSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// A port an installed integration's declaration lists for its page is held for that integration against `listen`, `listenSecure` and `udpBind` as it is against `connect`
// (net-own-loopback-ports.test.ts): no other principal binds a port a page is to take, so what core sends to that port is sent to that page.

const NODE = 'integration:https://nodes.example#node'
const PEER = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = ['24400-24500']
const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

async function holders (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps({ ownLoopbackPort, ...deps }))
  for (const holder of [APP, NODE, PEER]) {
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: RANGE } }, udp: { bind: { local: RANGE } } } }))
    await broker.grant(holder, 'tcp.listen.local', RANGE)
    await broker.grant(holder, 'udp.bind.local', RANGE)
  }
  return broker
}

describe('listen keeps off a port another principal declares', () => {
  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a grant over it, and opens nothing', async (_who, holder) => {
    const listen = vi.fn(async () => okListenedServer({ localPort: DECLARED }))
    const broker = await holders({ listen })

    const error = await rejection(broker.net.listen(holder, { port: DECLARED }))

    expect(error.code).toBe('denied')
    expect(error.platformCode).toBeUndefined()
    expect(listen).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it', async () => {
    const ports = [DECLARED, DECLARED + 1, DECLARED + 1]
    const listen = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => okListenedServer({ localPort: ports.shift() ?? 0 }))
    const broker = await holders({ listen })

    expect((await broker.net.listen(NODE, { port: DECLARED })).localPort).toBe(DECLARED)
    for (const holder of [APP, PEER]) expect((await broker.net.listen(holder, { port: DECLARED + 1 })).id).toEqual(expect.any(String))
    expect(listen).toHaveBeenCalledTimes(3)
  })

  it('closes a listener the system put on the declared port when it was asked for any port, and says denied', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: async () => okListenedServer({ localPort: DECLARED, destroy }) })

    expect((await rejection(broker.net.listen(APP, { port: 0 }))).code).toBe('denied')
    expect(destroy).toHaveBeenCalledWith('failed')
    expect(broker.app.integrationListenPortsSync().size).toBe(0)
  })
})

describe('udpBind keeps off a port another principal declares', () => {
  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a grant over it, and binds nothing', async (_who, holder) => {
    const bind = vi.fn(async () => okUdpSocket({ localPort: DECLARED }))
    const broker = await holders({ bind })

    expect((await rejection(broker.net.udpBind(holder, { port: DECLARED }))).code).toBe('denied')
    expect(bind).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it', async () => {
    const ports = [DECLARED, DECLARED + 1, DECLARED + 1]
    const bind = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => okUdpSocket({ localPort: ports.shift() ?? 0 }))
    const broker = await holders({ bind })

    expect((await broker.net.udpBind(NODE, { port: DECLARED })).localPort).toBe(DECLARED)
    for (const holder of [APP, PEER]) expect((await broker.net.udpBind(holder, { port: DECLARED + 1 })).id).toEqual(expect.any(String))
    expect(bind).toHaveBeenCalledTimes(3)
  })

  it('closes a socket the system put on the declared port when it was asked for any port, and says denied', async () => {
    const destroy = vi.fn()
    const broker = await holders({ bind: async () => okUdpSocket({ localPort: DECLARED, destroy }) })

    expect((await rejection(broker.net.udpBind(APP, { port: 0 }))).code).toBe('denied')
    expect(destroy).toHaveBeenCalledWith('failed')
  })
})
