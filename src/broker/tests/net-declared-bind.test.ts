import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedServer, okUdpSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { noFreePort } from '../errors.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import { declaredListens } from '../../main/verifier/page-node.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

// A port an installed integration's declaration lists for its page is held for that integration against `listen`, `listenSecure` and `udpBind` as it is against `connect`
// (net-own-loopback-ports.test.ts): no other principal binds a port a page is to take, so what core sends to that port is sent to that page. The refusal is the answer of a port
// something else on the machine has taken (`limit`, `EADDRINUSE`; `heldPortRefusal`), never a `denied`: a caller whose grant covers the port cannot tell a held port from a busy one.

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

    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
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

  it('closes a listener the system put on the declared port when it was asked for any port, and says the port is in use', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: async () => okListenedServer({ localPort: DECLARED, destroy }) })

    const error = await rejection(broker.net.listen(APP, { port: 0 }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
    expect(destroy).toHaveBeenCalledWith('failed')
    expect(broker.app.integrationListenPortsSync().size).toBe(0)
  })
})

describe('udpBind keeps off a port another principal declares', () => {
  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a grant over it, and binds nothing', async (_who, holder) => {
    const bind = vi.fn(async () => okUdpSocket({ localPort: DECLARED }))
    const broker = await holders({ bind })

    const error = await rejection(broker.net.udpBind(holder, { port: DECLARED }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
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

  it('closes a socket the system put on the declared port when it was asked for any port, and says the port is in use', async () => {
    const destroy = vi.fn()
    const broker = await holders({ bind: async () => okUdpSocket({ localPort: DECLARED, destroy }) })

    const error = await rejection(broker.net.udpBind(APP, { port: 0 }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
    expect(destroy).toHaveBeenCalledWith('failed')
  })
})

describe('what a declaration holds follows what the integration listens on', () => {
  const WIDE = 'integration:https://wide.example#wide'
  const entryOf = (principal: string, local: string[]): IntegrationEntry => ({ principal, declaration: { type: 'network-node', id: 'x', name: 'x', hosting: 'page', entry: 'n.html', codes: ['X_0_1'], capabilities: { net: { tcp: { listen: { local } } } } } }) as unknown as IntegrationEntry

  it('holds a wide declared range only on the ports its integration listens on, and reads them from the broker at each ask', async () => {
    const declare = [entryOf(WIDE, ['1024-65535'])]
    let live: Broker | undefined
    const wideOwn = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declaredListens(declare, (principal) => live?.app.listenPortsSync(principal) ?? new Set()), routeFront: () => false })
    live = createBroker(baseDeps({ ownLoopbackPort: wideOwn, listen: async () => okListenedServer({ localPort: 11_434 }) }))
    for (const holder of [APP, WIDE]) {
      live.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: ['11000-11999'] } } } }))
      await live.grant(holder, 'tcp.listen.local', ['11000-11999'])
    }

    const heard = vi.fn()
    live.app.onListenersChanged(heard)
    expect(live.app.listenPortsSync(WIDE).size).toBe(0)
    expect(live.app.listenedPortsSync().size).toBe(0)
    expect(wideOwn(11_434, APP)).toBe(false)
    const server = await live.net.listen(WIDE, { port: 11_434 })
    expect(heard).toHaveBeenCalledTimes(1)
    expect([...live.app.listenedPortsSync()]).toEqual([11_434])
    expect([...live.app.listenPortsSync(WIDE)]).toEqual([11_434])
    expect(live.app.listenPortsSync(APP).size).toBe(0)
    expect(wideOwn(11_434, APP)).toBe(true)
    expect(wideOwn(11_434, WIDE)).toBe(false)
    expect(wideOwn(11_435, APP)).toBe(false)
    await server.close()
    expect(heard).toHaveBeenCalledTimes(2)
    expect(wideOwn(11_434, APP)).toBe(false)
  })
})

describe('two integrations that declare overlapping ranges', () => {
  const ONE = 'integration:https://one.example#node'
  const TWO = 'integration:https://two.example#node'
  const OVERLAP = 24_407
  const RANGES = { [ONE]: ['24400-24410'], [TWO]: ['24405-24415'] }
  const entryOf = (principal: string, local: string[]): IntegrationEntry => ({ principal, declaration: { type: 'network-node', id: 'x', name: 'x', hosting: 'page', entry: 'n.html', codes: ['X_0_1'], capabilities: { net: { tcp: { listen: { local } } } } } }) as unknown as IntegrationEntry

  /** A broker whose own-port check reads both declarations live, as the browser's does, and whose listeners land where `landed.port` says. */
  async function overlapping (landed: { port: number }, busy?: Error): Promise<{ readonly live: Broker, readonly own: (port: number, caller: string) => boolean, readonly listen: ReturnType<typeof vi.fn> }> {
    const rows = [entryOf(ONE, RANGES[ONE]), entryOf(TWO, RANGES[TWO])]
    let live: Broker | undefined
    const own = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declaredListens(rows, (principal) => live?.app.listenPortsSync(principal) ?? new Set()), routeFront: () => false })
    const listen = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => {
      if (busy !== undefined) throw busy
      return okListenedServer({ localPort: landed.port })
    })
    live = createBroker(baseDeps({ ownLoopbackPort: own, listen }))
    for (const holder of [ONE, TWO]) {
      live.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: RANGES[holder as keyof typeof RANGES] } } } }))
      await live.grant(holder, 'tcp.listen.local', RANGES[holder as keyof typeof RANGES])
    }
    return { live, own, listen }
  }

  it('hold the overlap open to both while neither listens on it, and keep it from every other caller', async () => {
    const { own } = await overlapping({ port: OVERLAP })
    expect([own(OVERLAP, ONE), own(OVERLAP, TWO)]).toEqual([false, false])
    expect([own(OVERLAP, APP), own(OVERLAP, 'integration:https://third.example#node')]).toEqual([true, true])
    expect([own(24_400, TWO), own(24_415, ONE)]).toEqual([true, true])
  })

  it('give the overlap to the first that listens on it, and refuse the other in the words of a port something else holds, naming nobody', async () => {
    const landed = { port: OVERLAP }
    const { live, own, listen } = await overlapping(landed)
    const first = await live.net.listen(ONE, { port: OVERLAP })
    expect(first.localPort).toBe(OVERLAP)
    expect([own(OVERLAP, ONE), own(OVERLAP, TWO)]).toEqual([false, true])

    const refused = await rejection(live.net.listen(TWO, { port: OVERLAP }))
    expect(listen).toHaveBeenCalledTimes(1)
    const busy = noFreePort('EADDRINUSE')
    expect([refused.code, refused.platformCode, refused.message]).toEqual([busy.code, busy.platformCode, busy.message])
    expect(refused.message).not.toMatch(/integration|one\.example|two\.example/u)
  })

  it('let the refused one listen on another port of its range, and on the overlap once the first lets it go', async () => {
    const landed = { port: OVERLAP }
    const { live, own } = await overlapping(landed)
    const first = await live.net.listen(ONE, { port: OVERLAP })
    await rejection(live.net.listen(TWO, { port: OVERLAP }))

    landed.port = 24_412
    expect((await live.net.listen(TWO, { port: 24_412 })).localPort).toBe(24_412)

    await first.close()
    expect([own(OVERLAP, ONE), own(OVERLAP, TWO)]).toEqual([false, false])
    landed.port = OVERLAP
    expect((await live.net.listen(TWO, { port: OVERLAP })).localPort).toBe(OVERLAP)
    expect(own(OVERLAP, ONE)).toBe(true)
  })

  it('refuse a port something else holds in the same words, so the refused one reads nothing of the other integration from them', async () => {
    const taken = noFreePort('EADDRINUSE')
    const { live } = await overlapping({ port: 24_412 }, taken)
    const refused = await rejection(live.net.listen(TWO, { port: 24_412 }))
    expect([refused.code, refused.platformCode, refused.message]).toEqual([taken.code, taken.platformCode, taken.message])
  })
})
