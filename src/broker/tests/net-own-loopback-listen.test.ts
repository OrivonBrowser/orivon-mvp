import { createServer } from 'node:net'
import { createSocket } from 'node:dgram'
import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer, okListenedServer, skippingTaken } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { bindTcpServer } from '../adapters/node-adapters.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// A port an installed integration's declaration lists for its page's listeners is held against a connection (net-own-loopback-ports.test.ts) and against nothing a bind reads: until
// something listens on it, any principal that holds `tcp.listen` on a range with that port may listen on it. Once a listener of another principal really runs on a port, every other
// principal is refused it, as it is a port the loopback listeners Orivon runs hold. The refusal is the answer of a port something else holds (`limit`, `EADDRINUSE`), never one that says
// a port is held for an integration.

const NODE = 'integration:https://nodes.example#node'
const SIBLING = 'integration:https://nodes.example#reader'
const PEER = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = '24000-24999'
const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: DECLARED, hi: DECLARED }], routeFront: () => false })

async function holders (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps({ ownLoopbackPort, ...deps }))
  for (const holder of [APP, NODE, SIBLING, PEER]) {
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: [RANGE], network: [RANGE] } } } }))
    await broker.grant(holder, 'tcp.listen.local', [RANGE])
    await broker.grant(holder, 'tcp.listen.network', [RANGE])
  }
  return broker
}

describe('a port an integration declares is free to listen on until something listens there', () => {
  /** A listener lands on the first port of its ranges that the broker does not name taken, as the real adapters' bind loops do. */
  const firstFree = (ranges: ReadonlyArray<{ lo: number, hi: number }>, taken?: (port: number) => boolean): number => {
    for (const { lo, hi } of ranges) for (let port = lo; port <= hi; port += 1) if (taken?.(port) !== true) return port
    throw new Error('no free port')
  }

  it.each([['a site', APP], ['another integration', PEER]])('opens a listener for %s on the declared port while nothing listens on it, local or network, plain or secure', async (_who, holder) => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number, hi: number }>, _signal: unknown, _scope: unknown, taken?: (port: number) => boolean) => okListenedServer({ localPort: firstFree(ranges, taken) }))
    const listenSecure = vi.fn(async (ranges: ReadonlyArray<{ lo: number, hi: number }>, _signal: unknown, _scope: unknown, _tls: unknown, taken?: (port: number) => boolean) => okListenedSecureServer({ localPort: firstFree(ranges, taken) }))
    const broker = await holders({ listen, listenSecure })

    for (const scope of ['local', 'network'] as const) {
      const plain = await broker.net.listen(holder, { port: DECLARED, scope })
      expect(plain.localPort).toBe(DECLARED)
      await plain.close()
      const secure = await broker.net.listenSecure(holder, { port: DECLARED, scope, ...TLS })
      expect(secure.localPort).toBe(DECLARED)
      await secure.close()
    }
    expect(listen).toHaveBeenCalledTimes(2)
    expect(listenSecure).toHaveBeenCalledTimes(2)
  })

  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port once the declaring integration listens on it, local or network, plain or secure, and opens no listener', async (_who, holder) => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const listenSecure = vi.fn(async () => okListenedSecureServer())
    const broker = await holders({ listen: skippingTaken.listen(listen), listenSecure: skippingTaken.listenSecure(listenSecure) })
    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    expect(listen).toHaveBeenCalledTimes(1)

    for (const scope of ['local', 'network'] as const) {
      expect((await rejection(broker.net.listen(holder, { port: DECLARED, scope }))).code).toBe('limit')
      expect((await rejection(broker.net.listenSecure(holder, { port: DECLARED, scope, ...TLS }))).code).toBe('limit')
    }
    expect(listen, 'the adapter was asked once, for the declaring integration').toHaveBeenCalledTimes(1)
    expect(listenSecure).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it and any free port', async () => {
    // A listener lands where its ranges start: on the declared port when that is the port named, on a free one when the call names none.
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number, hi: number }>, _signal: unknown, _scope: unknown, taken?: (port: number) => boolean) => okListenedServer({ localPort: firstFree(ranges, taken) }))
    const broker = await holders({ listen })

    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    for (const [index, holder] of [APP, NODE, PEER].entries()) {
      await broker.net.listen(holder, { port: DECLARED + 1 + index, scope: 'local' })
      await broker.net.listen(holder, { port: 0, scope: 'local' })
    }
    expect(listen).toHaveBeenCalledTimes(7)
  })

  it('refuses an integration of another origin the port while another integration of the declaring package listens on it, and gives it once that listener is closed', async () => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = await holders({ listen: skippingTaken.listen(listen) })

    const sibling = await broker.net.listen(SIBLING, { port: DECLARED, scope: 'local' })
    expect(listen).toHaveBeenCalledTimes(1)
    expect((await rejection(broker.net.listen(PEER, { port: DECLARED, scope: 'local' }))).code).toBe('limit')
    expect(listen).toHaveBeenCalledTimes(1)

    await sibling.close()
    await broker.net.listen(PEER, { port: DECLARED, scope: 'local' })
    expect(listen).toHaveBeenCalledTimes(2)
  })

  it('reads the held ports live: a port held after the call is refused from then on', async () => {
    const held = new Set<number>()
    const listen = vi.fn(async () => okListenedServer())
    const broker = await holders({ listen: skippingTaken.listen(listen), ownLoopbackPort: (port) => held.has(port) })

    await broker.net.listen(PEER, { port: DECLARED, scope: 'local' })
    held.add(DECLARED)
    expect((await rejection(broker.net.listen(PEER, { port: DECLARED, scope: 'local' }))).code).toBe('limit')
    expect(listen).toHaveBeenCalledTimes(1)
  })
})

/** A listener that lands on the declared port whenever the ranges it is asked to bind within include it, as a random pick eventually does. */
function landing (destroy = vi.fn()) {
  return vi.fn(async (ranges: ReadonlyArray<{ lo: number, hi: number }>) => okListenedServer({ localPort: ranges.some((range) => range.lo <= DECLARED && DECLARED <= range.hi) ? DECLARED : ranges[0]!.lo, destroy }))
}

// Port 0 is any port in the granted ranges, picked at random, so a call that names no port can still land on a port another principal's listener holds, or one the loopback listeners
// Orivon runs hold: the listener is then closed and refused as a named taken port is. A port an integration only declares holds nothing, so a listener that lands there is kept.
describe('a listener that asks for any port is not left on a port that is taken', () => {
  it.each([['a site', APP], ['another integration', PEER]])('closes %s\'s listener that landed on a port the declaring integration listens on and refuses it, local or network, plain or secure', async (_who, holder) => {
    for (const scope of ['local', 'network'] as const) {
      const destroy = vi.fn()
      const secureDestroy = vi.fn()
      const listen = landing(destroy)
      const listenSecure = vi.fn(async () => okListenedSecureServer({ localPort: DECLARED, destroy: secureDestroy }))
      const broker = await holders({ listen, listenSecure })
      await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
      destroy.mockClear()

      expect((await rejection(broker.net.listen(holder, { port: 0, scope }))).code).toBe('limit')
      expect((await rejection(broker.net.listenSecure(holder, { port: 0, scope, ...TLS }))).code).toBe('limit')
      expect(destroy, 'the listener the pick opened is closed').toHaveBeenCalledTimes(1)
      expect(secureDestroy).toHaveBeenCalledTimes(1)
    }
  })

  it('keeps a listener that landed on a declared port nothing else listens on, for every caller', async () => {
    for (const holder of [APP, PEER, NODE]) {
      const destroy = vi.fn()
      const broker = await holders({ listen: landing(destroy) })
      expect((await broker.net.listen(holder, { port: 0, scope: 'local' })).localPort, holder).toBe(DECLARED)
      expect(destroy).not.toHaveBeenCalled()
    }
  })

  it('closes a listener that landed on a port Orivon listens on and refuses it, for every caller', async () => {
    const OWN = 23_001
    const own = ownLoopbackPortCheck({ verifier: () => new Set([OWN]), nodes: () => new Set(), declared: () => [{ principal: NODE, lo: OWN, hi: OWN }], routeFront: () => false })
    for (const holder of [APP, PEER, NODE]) {
      const destroy = vi.fn()
      const broker = await holders({ ownLoopbackPort: own, listen: vi.fn(async () => okListenedServer({ localPort: OWN, destroy })) })
      expect((await rejection(broker.net.listen(holder, { port: 0, scope: 'local' }))).code, holder).toBe('limit')
      expect(destroy).toHaveBeenCalledTimes(1)
    }
  })

  it('refuses a listener a host opens through its own route as it refuses one the broker opens', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: landing(destroy) })
    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    destroy.mockClear()
    const host = broker.netOn({})
    expect((await rejection(host.listen(PEER, { port: 0, scope: 'local' }))).code).toBe('limit')
    expect(destroy).toHaveBeenCalledTimes(1)
  })
})

// The check of a port is asked after a listener is bound on a port the system gave: a check that fails is no reason to leave that listener open, registered nowhere.
describe('a listener that asks for any port is closed when the check of the port it landed on fails', () => {
  it('closes the plain and the secure listener and tells the caller the failure', async () => {
    const destroy = vi.fn()
    const secureDestroy = vi.fn()
    const broker = await holders({
      listen: landing(destroy),
      listenSecure: vi.fn(async () => okListenedSecureServer({ localPort: DECLARED, destroy: secureDestroy })),
      ownLoopbackPort: () => { throw new Error('the check failed') }
    })
    await expect(broker.net.listen(APP, { port: 0, scope: 'local' })).rejects.toThrow('the check failed')
    await expect(broker.net.listenSecure(APP, { port: 0, scope: 'local', ...TLS })).rejects.toThrow('the check failed')
    expect(destroy).toHaveBeenCalledTimes(1)
    expect(secureDestroy).toHaveBeenCalledTimes(1)
  })
})

// A caller that holds a range can learn from a denied bind inside it only that the port is taken, so a port another principal's listener holds is answered as an operating system answers a port
// something else listens on: the code, the words and the platform code of the real answer, which no refusal of a grant shares. A caller then cannot tell the
// port an integration's page listens on from a port another program holds.
describe('a refusal of a taken port reads as a port in use', () => {
  const OUTSIDE = 25_000

  /** What binding a port a real listener holds answers: the one shape a held port must have. */
  async function realAnswer (): Promise<{ readonly port: number, readonly tcp: Error & { code?: string, platformCode?: string }, readonly udp: Error & { code?: string, platformCode?: string } }> {
    const holder = createServer()
    await new Promise<void>((resolve) => { holder.listen(0, '127.0.0.1', resolve) })
    const port = (holder.address() as { port: number }).port
    const datagrams = createSocket('udp4')
    await new Promise<void>((resolve) => { datagrams.bind(port, '127.0.0.1', resolve) })
    try {
      const tcp = await bindTcpServer([{ lo: port, hi: port }], new AbortController().signal, 'local').then(() => undefined, (error: unknown) => error as Error)
      const udp = await bindUdp([{ lo: port, hi: port }], new AbortController().signal, 'local').then(() => undefined, (error: unknown) => error as Error)
      return { port, tcp: tcp as never, udp: udp as never }
    } finally {
      datagrams.close()
      await new Promise<void>((resolve) => { holder.close(() => resolve()) })
    }
  }

  it('has the code, the words and the platform code of the answer a real program holding the port gets, for a port the declaring integration listens on, named or landed on, plain or secure', async () => {
    const real = await realAnswer()
    expect(real.tcp.code, 'a port a program holds is a limit').toBe('limit')
    expect(real.tcp.platformCode).toBe('EADDRINUSE')
    const broker = await holders({ listen: landing(), listenSecure: vi.fn(async () => okListenedSecureServer({ localPort: DECLARED })) })
    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    const refusals = [
      await rejection(broker.net.listen(PEER, { port: DECLARED, scope: 'local' })),
      await rejection(broker.net.listen(PEER, { port: 0, scope: 'local' })),
      await rejection(broker.net.listenSecure(PEER, { port: DECLARED, scope: 'local', ...TLS })),
      await rejection(broker.net.listenSecure(PEER, { port: 0, scope: 'local', ...TLS }))
    ]
    for (const refusal of refusals) {
      expect(refusal.code).toBe(real.tcp.code)
      expect(refusal.message).toBe(real.tcp.message)
      expect(refusal.platformCode).toBe(real.tcp.platformCode)
    }
  })

  it('answers a datagram socket bind as it answers a datagram port a real program holds', async () => {
    const real = await realAnswer()
    const world = createBroker(baseDeps({ ownLoopbackPort: () => true, bind: skippingTaken.bind(vi.fn()) }))
    world.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [String(real.port)] } } } }))
    await world.grant(APP, 'udp.bind.local', [String(real.port)])
    const refusal = await rejection(world.net.udpBind(APP, { port: real.port, scope: 'local' }))
    expect(refusal.code).toBe(real.udp.code)
    expect(refusal.message).toBe(real.udp.message)
    expect(refusal.platformCode).toBe(real.udp.platformCode)
  })

  it('still refuses a port the grant does not cover as denied, with no platform code, so only a port the caller may bind can read as in use', async () => {
    const broker = await holders({ listen: landing() })
    const outside = await rejection(broker.net.listen(PEER, { port: OUTSIDE, scope: 'local' }))
    expect(outside.code).toBe('denied')
    expect(outside.platformCode).toBeUndefined()
  })
})

// A loopback port Orivon listens on itself (the verifier's, a held node's, a route front's) is refused to a listener before anything is bound, and to a connection before anything is dialled,
// whatever the caller's grants name: the listener as a port in use, which is what it is and what a port another program holds answers, the connection as a refusal.
describe('a port Orivon listens on itself is neither listened on nor dialled', () => {
  const OWN = [23_001, 24_002, 25_003]
  const own = ownLoopbackPortCheck({ verifier: () => new Set([OWN[0]!]), nodes: () => new Set([OWN[1]!]), declared: () => [], routeFront: (port) => port === OWN[2] })

  async function world () {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const listenSecure = vi.fn(async () => okListenedSecureServer())
    const dial = vi.fn()
    const broker = createBroker(baseDeps({ ownLoopbackPort: own, listen: skippingTaken.listen(listen), listenSecure: skippingTaken.listenSecure(listenSecure), dial, resolve: async () => ['127.0.0.1'] }))
    const listening = ['23000-25999']
    broker.registerApp(APP, manifestWith({ net: { tcp: { listen: { local: listening, network: listening }, connect: OWN.map((port) => `127.0.0.1:${String(port)}`) } } }))
    await broker.grant(APP, 'tcp.listen.local', listening)
    await broker.grant(APP, 'tcp.listen.network', listening)
    await broker.grant(APP, 'tcp.connect', OWN.map((port) => `127.0.0.1:${String(port)}`))
    return { broker, listen, listenSecure, dial }
  }

  it('answers a listener on one as a port in use, in the very words of a port a program holds, and binds nothing', async () => {
    const real = await (async () => {
      const holder = createServer()
      await new Promise<void>((resolve) => { holder.listen(0, '127.0.0.1', resolve) })
      try {
        return await bindTcpServer([{ lo: (holder.address() as { port: number }).port, hi: (holder.address() as { port: number }).port }], new AbortController().signal, 'local').then(() => undefined, (error: unknown) => error as Error & { code?: string, platformCode?: string })
      } finally {
        await new Promise<void>((resolve) => { holder.close(() => { resolve() }) })
      }
    })()
    const { broker, listen, listenSecure } = await world()
    for (const port of OWN) {
      for (const scope of ['local', 'network'] as const) {
        for (const refusal of [await rejection(broker.net.listen(APP, { port, scope })), await rejection(broker.net.listenSecure(APP, { port, scope, ...TLS }))]) {
          expect([refusal.code, refusal.platformCode, refusal.message], `${String(port)} ${scope}`).toEqual([real?.code, real?.platformCode, real?.message])
        }
      }
    }
    expect(listen).not.toHaveBeenCalled()
    expect(listenSecure).not.toHaveBeenCalled()
  })

  it('refuses a connection to one as a connection to a closed port is refused, before it dials, and lets the ports around it listen', async () => {
    const { broker, listen, dial } = await world()
    for (const port of OWN) {
      const refused = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port }))
      expect([refused.code, refused.platformCode], String(port)).toEqual(['unreachable', 'ECONNREFUSED'])
    }
    expect(dial).not.toHaveBeenCalled()
    for (const port of OWN) await broker.net.listen(APP, { port: port + 1, scope: 'local' })
    expect(listen).toHaveBeenCalledTimes(OWN.length)
  })
})

// A declaration an integration is installed or updated with holds no port for a bind, so it ends no listener another principal already has on a port it lists. A listener of Orivon's
// own that holds a port a page listens on ends that listener when the broker is told: the browser tells it at each change of the integration registry and at no other moment, so a
// route front that opens alone ends nothing until the next change, and the broker then ends every other principal's listener on a port the loopback listeners Orivon runs hold.
describe('what ends the listeners other principals already have on a port', () => {
  function changing () {
    const declared: Array<{ principal: string, lo: number, hi: number }> = []
    const fronts = new Set<number>()
    const subscribers = new Set<() => void>()
    const tell = (): void => { for (const listener of [...subscribers]) listener() }
    return {
      ownLoopbackPort: ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declared, routeFront: (port) => fronts.has(port) }),
      heldPortsChanged: (listener: () => void) => { subscribers.add(listener); return () => { subscribers.delete(listener) } },
      declare: (principal: string, lo: number, hi = lo) => {
        declared.push({ principal, lo, hi })
        tell()
      },
      /** A route front starts listening: nothing tells the broker, as in the browser. */
      openFront: (port: number) => {
        fronts.add(port)
      },
      /** The integration registry changes: what the browser tells the broker. */
      registryChanged: tell
    }
  }

  it('leaves the listeners of a site and of another integration open when an integration is installed with a declaration that lists their port, plain and secure', async () => {
    const world = changing()
    const opened: Array<{ port: number, destroy: ReturnType<typeof vi.fn> }> = []
    const open = (port: number) => { const destroy = vi.fn(); opened.push({ port, destroy }); return destroy }
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const listenSecure = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedSecureServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const broker = await holders({ listen, listenSecure, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })

    await broker.net.listen(APP, { port: DECLARED, scope: 'local' })
    await broker.net.listenSecure(PEER, { port: DECLARED + 1, scope: 'local', ...TLS })
    expect(opened.map((one) => one.destroy.mock.calls.length)).toEqual([0, 0])

    world.declare(NODE, DECLARED, DECLARED + 1)

    expect(opened.map((one) => one.destroy.mock.calls.length), 'nothing is ended: a declaration holds nothing for a bind').toEqual([0, 0])
    expect(broker.app.listenedPortsSync()).toEqual(new Set([DECLARED, DECLARED + 1]))
    // The declaring integration is then refused the port a page listens on, as a program holds it.
    expect((await rejection(broker.net.listen(NODE, { port: DECLARED, scope: 'local' }))).code).toBe('limit')
  })

  it('leaves the listener of an integration of the declaring package and the one of an integration of another origin open', async () => {
    const world = changing()
    const kept = vi.fn()
    const alsoKept = vi.fn()
    const destroys = [kept, alsoKept]
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy: destroys.shift() ?? vi.fn() }))
    const broker = await holders({ listen, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })
    await broker.net.listen(SIBLING, { port: DECLARED, scope: 'local' })
    await broker.net.listen(PEER, { port: DECLARED + 1, scope: 'local' })

    world.declare(NODE, DECLARED, DECLARED + 1)

    expect(kept).not.toHaveBeenCalled()
    expect(alsoKept).not.toHaveBeenCalled()
  })

  it('ends the listeners of a site and of another integration on a port a listener of Orivon\'s own holds when the registry next changes, plain and secure, and keeps every other port', async () => {
    const world = changing()
    const opened: Array<{ port: number, destroy: ReturnType<typeof vi.fn> }> = []
    const open = (port: number) => { const destroy = vi.fn(); opened.push({ port, destroy }); return destroy }
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const listenSecure = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedSecureServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const broker = await holders({ listen, listenSecure, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })

    const site = await broker.net.listen(APP, { port: DECLARED, scope: 'local' })
    await broker.net.listenSecure(PEER, { port: DECLARED + 1, scope: 'local', ...TLS })
    await broker.net.listen(PEER, { port: DECLARED + 2, scope: 'local' })
    await broker.net.listen(NODE, { port: DECLARED + 3, scope: 'local' })
    expect(opened.map((one) => one.destroy.mock.calls.length)).toEqual([0, 0, 0, 0])

    world.openFront(DECLARED)
    world.openFront(DECLARED + 1)
    world.openFront(DECLARED + 3)
    expect(opened.map((one) => one.destroy.mock.calls.length), 'a front that opens alone ends nothing: the broker is told at registry changes only').toEqual([0, 0, 0, 0])

    world.registryChanged()

    expect(opened.map((one) => one.destroy.mock.calls.length), 'the listeners on a port Orivon listens on are ended, the integration\'s own among them, and nothing else').toEqual([1, 1, 0, 1])
    await expect(site.closed, 'the site learns its listener was refused').rejects.toMatchObject({ code: 'denied' })
    // Ended once: another change has nothing left to end.
    world.openFront(DECLARED + 100)
    world.registryChanged()
    expect(opened.map((one) => one.destroy.mock.calls.length)).toEqual([1, 1, 0, 1])
  })

  it('ends nothing when a change holds no port a listener is on', async () => {
    const world = changing()
    const destroy = vi.fn()
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy }))
    const broker = await holders({ listen, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })
    await broker.net.listen(APP, { port: DECLARED + 1, scope: 'local' })
    world.declare(NODE, DECLARED)
    world.openFront(DECLARED)
    world.registryChanged()
    expect(destroy).not.toHaveBeenCalled()
  })
})
