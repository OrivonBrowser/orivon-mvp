import { beforeAll, describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer, okListenedServer, okUdpSocket, skippingTaken } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { noFreePort } from '../errors.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { TakenPort } from '../policy/bind.js'
import { listenSecureTcp } from '../adapters/tls-listen-adapter.js'
import { generateTlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import type { TlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import { declaredListens } from '../../main/verifier/page-node.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'

// A port an installed integration's declaration lists for its page is held against `connect` (net-own-loopback-ports.test.ts) and holds nothing against `listen`, `listenSecure` and
// `udpBind`: until something listens on it, it is free to every caller. A port a listener really runs on is taken for every other principal, whoever declared it. The refusal is the answer of a
// port something else on the machine has taken (`limit`, `EADDRINUSE`; `heldPortRefusal`), never a `denied`: a caller whose grant covers the port cannot tell a taken port from a busy one.

const NODE = 'integration:https://nodes.example#node'
const PEER = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = ['24400-24500']
const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

async function holders (deps: Partial<CreateBrokerOptions>, scope: 'local' | 'network' = 'local'): Promise<Broker> {
  const broker = createBroker(baseDeps({ ownLoopbackPort, ...deps }))
  for (const holder of [APP, NODE, PEER]) {
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { [scope]: RANGE } }, udp: { bind: { local: RANGE } } } }))
    await broker.grant(holder, `tcp.listen.${scope}`, RANGE)
    await broker.grant(holder, 'udp.bind.local', RANGE)
  }
  return broker
}

describe('listen reads a declared port as free until a listener is on it', () => {
  it.each([['a site', APP], ['another integration', PEER]])('opens a listener for %s on the declared port while nothing listens on it', async (_who, holder) => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = await holders({ listen: skippingTaken.listen(listen) })

    const server = await broker.net.listen(holder, { port: DECLARED })

    expect(server.localPort).toBe(DECLARED)
    expect(listen).toHaveBeenCalledTimes(1)
  })

  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a grant over it once the declaring integration listens on it, and opens nothing', async (_who, holder) => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = await holders({ listen: skippingTaken.listen(listen) })
    await broker.net.listen(NODE, { port: DECLARED })

    const error = await rejection(broker.net.listen(holder, { port: DECLARED }))

    const busy = noFreePort('EADDRINUSE')
    expect([error.code, error.platformCode, error.message], 'the answer of a port another program holds').toEqual([busy.code, busy.platformCode, busy.message])
    expect(listen, 'only the declaring integration\'s listener was opened').toHaveBeenCalledTimes(1)
  })

  it('serves the declaring integration its own port, and every caller the ports next to it', async () => {
    const ports = [DECLARED, DECLARED + 1, DECLARED + 2]
    const listen = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => okListenedServer({ localPort: ports.shift() ?? 0 }))
    const broker = await holders({ listen })

    expect((await broker.net.listen(NODE, { port: DECLARED })).localPort).toBe(DECLARED)
    for (const [index, holder] of [APP, PEER].entries()) expect((await broker.net.listen(holder, { port: DECLARED + 1 + index })).id).toEqual(expect.any(String))
    expect(listen).toHaveBeenCalledTimes(3)
  })

  it('closes a listener the system put on a port the declaring integration listens on when it was asked for any port, and says the port is in use', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: async () => okListenedServer({ localPort: DECLARED, destroy }) })
    await broker.net.listen(NODE, { port: DECLARED })
    destroy.mockClear()

    const error = await rejection(broker.net.listen(APP, { port: 0 }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
    expect(destroy).toHaveBeenCalledWith('failed')
    expect(broker.app.listenPortsSync(APP).size).toBe(0)
  })
})

describe('udpBind reads a declared port as free until a listener is on it', () => {
  it.each([['a site', APP], ['another integration', PEER]])('binds %s on the declared port while nothing listens on it', async (_who, holder) => {
    const bind = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okUdpSocket({ localPort: ranges[0]!.lo }))
    const broker = await holders({ bind: skippingTaken.bind(bind) })

    expect((await broker.net.udpBind(holder, { port: DECLARED })).localPort).toBe(DECLARED)
    expect(bind).toHaveBeenCalledTimes(1)
  })

  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port with a grant over it once the declaring integration has bound it, and binds nothing', async (_who, holder) => {
    const bind = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okUdpSocket({ localPort: ranges[0]!.lo }))
    const broker = await holders({ bind: skippingTaken.bind(bind) })
    await broker.net.udpBind(NODE, { port: DECLARED })
    expect(bind).toHaveBeenCalledTimes(1)

    const error = await rejection(broker.net.udpBind(holder, { port: DECLARED }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
    expect(bind).toHaveBeenCalledTimes(1)
  })

  it('reads a TCP listener on a port as no UDP socket of its number, and a UDP socket as no TCP listener, so the same number may be held in each kind by another principal', async () => {
    const broker = await holders({ listen: async (ranges) => okListenedServer({ localPort: ranges[0]!.lo }), bind: async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo }) })
    await broker.net.listen(NODE, { port: DECLARED })
    await broker.net.udpBind(NODE, { port: DECLARED + 1 })

    expect((await broker.net.udpBind(PEER, { port: DECLARED })).localPort).toBe(DECLARED)
    expect((await broker.net.listen(PEER, { port: DECLARED + 1 })).localPort).toBe(DECLARED + 1)
  })

  it('serves the declaring integration its own port, and every caller the ports next to it', async () => {
    const ports = [DECLARED, DECLARED + 1, DECLARED + 2]
    const bind = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => okUdpSocket({ localPort: ports.shift() ?? 0 }))
    const broker = await holders({ bind })

    expect((await broker.net.udpBind(NODE, { port: DECLARED })).localPort).toBe(DECLARED)
    for (const [index, holder] of [APP, PEER].entries()) expect((await broker.net.udpBind(holder, { port: DECLARED + 1 + index })).id).toEqual(expect.any(String))
    expect(bind).toHaveBeenCalledTimes(3)
  })

  it('closes a socket the system put on a port the declaring integration has bound when it was asked for any port, and says the port is in use', async () => {
    const destroy = vi.fn()
    const broker = await holders({ bind: async () => okUdpSocket({ localPort: DECLARED, destroy }) })
    await broker.net.udpBind(NODE, { port: DECLARED })
    destroy.mockClear()

    const error = await rejection(broker.net.udpBind(APP, { port: 0 }))
    expect(error.code).toBe('limit')
    expect(error.platformCode).toBe('EADDRINUSE')
    expect(destroy).toHaveBeenCalledWith('failed')
  })
})

describe('what a declaration holds against a dial follows what the integration listens on', () => {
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

  /** A broker whose own-port check reads both declarations live, as the browser's does, and whose listeners land where `landed.port` says, unless the port asked for is one the broker hands the adapter as taken (`skippingTaken`). */
  async function overlapping (landed: { port: number }, busy?: Error): Promise<{ readonly live: Broker, readonly own: (port: number, caller: string) => boolean, readonly listen: ReturnType<typeof vi.fn> }> {
    const rows = [entryOf(ONE, RANGES[ONE]), entryOf(TWO, RANGES[TWO])]
    let live: Broker | undefined
    const own = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declaredListens(rows, (principal) => live?.app.listenPortsSync(principal) ?? new Set()), routeFront: () => false })
    const listen = vi.fn(async (_ranges: unknown, _signal: unknown, _scope: unknown) => {
      if (busy !== undefined) throw busy
      return okListenedServer({ localPort: landed.port })
    })
    live = createBroker(baseDeps({ ownLoopbackPort: own, listen: skippingTaken.listen(listen) }))
    for (const holder of [ONE, TWO]) {
      live.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: RANGES[holder as keyof typeof RANGES] } } } }))
      await live.grant(holder, 'tcp.listen.local', RANGES[holder as keyof typeof RANGES])
    }
    return { live, own, listen }
  }

  it('hold the overlap open to a dial from both while neither listens on it, and keep it from every other caller', async () => {
    const { own } = await overlapping({ port: OVERLAP })
    expect([own(OVERLAP, ONE), own(OVERLAP, TWO)]).toEqual([false, false])
    expect([own(OVERLAP, APP), own(OVERLAP, 'integration:https://third.example#node')]).toEqual([true, true])
    expect([own(24_400, TWO), own(24_415, ONE)]).toEqual([true, true])
  })

  it('give the overlap to the first that listens on it, and refuse the other listener in the words of a port something else holds, naming nobody', async () => {
    const landed = { port: OVERLAP }
    const { live, own, listen } = await overlapping(landed)
    const first = await live.net.listen(ONE, { port: OVERLAP })
    expect(first.localPort).toBe(OVERLAP)
    expect([own(OVERLAP, ONE), own(OVERLAP, TWO)]).toEqual([false, true])

    const refused = await rejection(live.net.listen(TWO, { port: OVERLAP }))
    expect(listen, 'the port held for the first is handed to the adapter\'s bind loop as taken, which opens nothing on it').toHaveBeenCalledTimes(1)
    expect(live.app.listenPortsSync(TWO).has(OVERLAP)).toBe(false)
    expect([...live.app.listenPortsSync(ONE)]).toEqual([OVERLAP])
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

// A held port is taken to the adapter's bind loop, so each check of a bind runs for it in the order it runs for any port: the proxy, the socket allowance, the credentials. A caller
// that is refused by one of them gets the answer every port gets, never the one of a port in use, so it cannot read from the order which ports are held.
describe('a held port goes through every check of a bind as any port does', () => {
  // The held port is one Orivon's own listener holds (the verifier's), and an installed integration declares it too: the declaration changes nothing for a bind.
  const HELD = DECLARED
  const heldHere = ownLoopbackPortCheck({ verifier: () => new Set([HELD]), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })
  const FREE = DECLARED + 1
  const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
  const seenBy = (error: { code: string, message: string, platformCode?: string }): unknown[] => [error.code, error.message, error.platformCode]
  let tlsFixture: TlsFixture
  beforeAll(() => { tlsFixture = generateTlsFixture() })

  it('hands the adapter the ports held for another principal as taken, read at each ask, and none of them to the integration they are held for', async () => {
    const held = new Set<number>()
    const handed: Record<string, TakenPort | undefined> = {}
    const broker = await holders({
      ownLoopbackPort: (port, caller) => held.has(port) && caller !== NODE,
      listen: async (_ranges, _signal, _scope, taken) => { handed.listen = taken; return okListenedServer() },
      listenSecure: async (_ranges, _signal, _scope, _tls, taken) => { handed.listenSecure = taken; return okListenedSecureServer() },
      bind: async (_ranges, _signal, _scope, taken) => { handed.bind = taken; return okUdpSocket() }
    })
    const askers = {
      listen: async (holder: string) => await broker.net.listen(holder, { port: 0 }),
      listenSecure: async (holder: string) => await broker.net.listenSecure(holder, { port: 0, ...TLS }),
      bind: async (holder: string) => await broker.net.udpBind(holder, { port: 0 })
    }
    for (const [kind, ask] of Object.entries(askers)) {
      held.clear()
      await (await ask(PEER)).close()
      const taken = handed[kind]!
      expect(taken(DECLARED), `${kind}: nothing is held yet`).toBe(false)
      held.add(DECLARED)
      expect([taken(DECLARED), taken(FREE)], `${kind}: read when asked, not when handed over`).toEqual([true, false])
      await (await ask(NODE)).close()
      expect(handed[kind]!(DECLARED), `${kind}: not taken for the integration it is held for`).toBe(false)
    }
  })

  it('reads the held set once for a bind that asks about many ports, and again for the next bind', async () => {
    const held = new Set([DECLARED])
    const snapshot = vi.fn((caller: string) => { const read = new Set(held); return (port: number): boolean => read.has(port) && caller !== NODE })
    const live = vi.fn((port: number, caller: string) => held.has(port) && caller !== NODE)
    const dial = vi.fn((_port: number, _caller: string) => false)
    const around = Array.from({ length: 17 }, (_, index) => DECLARED - 8 + index)
    const asked: Record<string, boolean[]> = {}
    const broker = await holders({
      ownLoopbackPort: Object.assign(dial, { forBind: Object.assign(live, { snapshot }) }),
      listen: async (_ranges, _signal, _scope, taken) => {
        asked.listen = around.map((port) => taken?.(port) === true)
        held.add(DECLARED + 3)
        asked.listenAfter = [taken?.(DECLARED + 3) === true]
        return okListenedServer()
      },
      bind: async (_ranges, _signal, _scope, taken) => { asked.bind = around.map((port) => taken?.(port) === true); return okUdpSocket() }
    })

    await broker.net.listen(PEER, { port: 0 })
    expect(snapshot, '17 ports asked about, one read').toHaveBeenCalledTimes(1)
    expect(asked.listen!.filter(Boolean)).toHaveLength(1)
    expect(asked.listenAfter, 'a port held while the adapter picked is the landing check\'s').toEqual([false])
    expect(live.mock.calls.map(([port]) => port), 'the live read is the landing check\'s alone').toEqual([6881])
    expect(dial, 'a bind never asks the check of a dial').not.toHaveBeenCalled()

    await broker.net.udpBind(PEER, { port: 0 })
    expect(snapshot, 'the next bind reads again').toHaveBeenCalledTimes(2)
    expect(asked.bind!.filter(Boolean)).toHaveLength(2)
  })

  it('answers a held port and a free one alike when a system proxy is configured, as denied, and opens nothing', async () => {
    const listen = vi.fn(async () => okListenedServer())
    const bind = vi.fn(async () => okUdpSocket())
    const broker = await holders({ ownLoopbackPort: heldHere, proxyConfigured: async () => true, listen: skippingTaken.listen(listen), bind: skippingTaken.bind(bind) }, 'network')
    for (const holder of [APP, PEER]) {
      const answers = [
        await rejection(broker.net.listen(holder, { port: DECLARED, scope: 'network' })),
        await rejection(broker.net.listen(holder, { port: FREE, scope: 'network' })),
        await rejection(broker.net.udpBind(holder, { port: DECLARED })),
        await rejection(broker.net.udpBind(holder, { port: FREE }))
      ].map(seenBy)
      expect(answers[0]).toEqual(answers[1])
      expect(answers[2]).toEqual(answers[3])
      expect(answers[0]![0]).toBe('denied')
      expect(answers[2]![0]).toBe('denied')
    }
    expect(listen).not.toHaveBeenCalled()
    expect(bind).not.toHaveBeenCalled()
  })

  it('answers a held port as busy and opens a free one on loopback when a system proxy is configured, as with none', async () => {
    for (const proxied of [true, false]) {
      const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
      const broker = await holders({ ownLoopbackPort: heldHere, proxyConfigured: async () => proxied, listen: skippingTaken.listen(listen) })
      expect(seenBy(await rejection(broker.net.listen(PEER, { port: DECLARED })))).toEqual(seenBy(noFreePort('EADDRINUSE')))
      expect((await broker.net.listen(PEER, { port: FREE })).localPort).toBe(FREE)
      expect(listen).toHaveBeenCalledTimes(1)
    }
  })

  it('answers a held port and a free one alike from an origin at its socket allowance, and opens nothing more', async () => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = createBroker(baseDeps({ ownLoopbackPort: heldHere, listen: skippingTaken.listen(listen) }))
    broker.registerApp(PEER, manifestWith({ net: { tcp: { listen: { local: RANGE } }, concurrentSockets: 1 } }))
    await broker.grant(PEER, 'tcp.listen.local', RANGE)
    await broker.net.listen(PEER, { port: FREE + 1 })

    const held = await rejection(broker.net.listen(PEER, { port: DECLARED }))
    const free = await rejection(broker.net.listen(PEER, { port: FREE }))

    expect(seenBy(held)).toEqual(seenBy(free))
    expect(held.code).toBe('limit')
    expect(held.platformCode, 'the allowance answers, never a port in use').toBeUndefined()
    expect(listen).toHaveBeenCalledTimes(1)
  })

  it('answers a held port and a free one alike from an origin at its socket allowance for udpBind, and binds nothing more', async () => {
    const bind = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okUdpSocket({ localPort: ranges[0]!.lo }))
    const broker = createBroker(baseDeps({ ownLoopbackPort: heldHere, bind: skippingTaken.bind(bind) }))
    broker.registerApp(PEER, manifestWith({ net: { udp: { bind: { local: RANGE } }, concurrentSockets: 1 } }))
    await broker.grant(PEER, 'udp.bind.local', RANGE)
    await broker.net.udpBind(PEER, { port: FREE + 1 })

    const held = await rejection(broker.net.udpBind(PEER, { port: DECLARED }))
    const free = await rejection(broker.net.udpBind(PEER, { port: FREE }))

    expect(seenBy(held)).toEqual(seenBy(free))
    expect(held.code).toBe('limit')
    expect(held.platformCode, 'the allowance answers, never a port in use').toBeUndefined()
    expect(bind, 'neither refusal reached the adapter').toHaveBeenCalledTimes(1)
  })

  it('answers credentials the runtime cannot load as invalid on a held port as on a free one', async () => {
    const broker = await holders({ ownLoopbackPort: heldHere, listenSecure: listenSecureTcp })

    const held = await rejection(broker.net.listenSecure(PEER, { port: DECLARED, ...TLS }))
    const free = await rejection(broker.net.listenSecure(PEER, { port: FREE, ...TLS }))

    expect(held.code).toBe('invalid')
    expect(seenBy(held)).toEqual(seenBy(free))
  })

  it('answers valid credentials on a held port as a port in use, and opens no listener there', async () => {
    const broker = await holders({ ownLoopbackPort: heldHere, listenSecure: listenSecureTcp })
    const error = await rejection(broker.net.listenSecure(PEER, { port: DECLARED, cert: tlsFixture.leafCert, key: tlsFixture.leafKey }))
    expect(error).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    expect(broker.app.integrationListenPortsSync().size).toBe(0)
  })
})

// The loopback port the broker keeps free of every listener (adapters/closed-port.ts) is held for every caller, so a bind on it is taken to the adapter's bind loop as a port another
// program holds is, and nothing is opened on it: the dials a held port is answered with arrive there, and only a program on this computer may listen to them.
describe('the port the broker keeps closed is taken to a bind as a held port is', () => {
  const CLOSED = 24_461
  const NEXT = CLOSED + 1
  const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
  let kept: number | undefined
  const withClosed = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false, closed: () => kept })

  const kinds = {
    listen: (open: ReturnType<typeof vi.fn>) => ({ listen: skippingTaken.listen(open as never) }),
    listenSecure: (open: ReturnType<typeof vi.fn>) => ({ listenSecure: skippingTaken.listenSecure(open as never) }),
    udpBind: (open: ReturnType<typeof vi.fn>) => ({ bind: skippingTaken.bind(open as never) })
  }
  const asks = {
    listen: async (broker: Broker, holder: string, port: number) => await broker.net.listen(holder, { port }),
    listenSecure: async (broker: Broker, holder: string, port: number) => await broker.net.listenSecure(holder, { port, ...TLS }),
    udpBind: async (broker: Broker, holder: string, port: number) => await broker.net.udpBind(holder, { port })
  }
  const opened = {
    listen: (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }),
    listenSecure: (ranges: ReadonlyArray<{ lo: number }>) => okListenedSecureServer({ localPort: ranges[0]!.lo }),
    udpBind: (ranges: ReadonlyArray<{ lo: number }>) => okUdpSocket({ localPort: ranges[0]!.lo })
  }

  it.each(['listen', 'listenSecure', 'udpBind'] as const)('%s: answers a port in use for it, for every caller, and opens nothing there', async (kind) => {
    kept = CLOSED
    const open = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => opened[kind](ranges))
    const broker = await holders({ ownLoopbackPort: withClosed, ...kinds[kind](open) })

    for (const holder of [APP, PEER, NODE]) {
      const error = await rejection(asks[kind](broker, holder, CLOSED))
      expect(error, `${holder}`).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    }
    expect(open, 'the adapter was never asked to open it').not.toHaveBeenCalled()

    await asks[kind](broker, APP, NEXT)
    expect(open, 'the port beside it is bound as any port is').toHaveBeenCalledTimes(1)
  })

  it.each(['listen', 'listenSecure', 'udpBind'] as const)('%s: opens it again once the broker keeps no such port, and keeps off the one it moved to', async (kind) => {
    const open = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => opened[kind](ranges))
    const broker = await holders({ ownLoopbackPort: withClosed, ...kinds[kind](open) })

    kept = CLOSED + 5
    await asks[kind](broker, APP, CLOSED)
    expect(open).toHaveBeenCalledTimes(1)
    await rejection(asks[kind](broker, APP, CLOSED + 5))
    expect(open, 'the port it moved to is taken, and the old one is not').toHaveBeenCalledTimes(1)
    kept = undefined
    await asks[kind](broker, APP, CLOSED + 5)
    expect(open, 'none picked: nothing is held').toHaveBeenCalledTimes(2)
  })
})
