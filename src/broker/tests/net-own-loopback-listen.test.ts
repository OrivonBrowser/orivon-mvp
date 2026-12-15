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

// A port an installed integration's declaration lists for its page's listeners is held for that integration, a listener as much as a connection or a
// socket: any other principal that holds `tcp.listen` on a range with that port is refused it, so it cannot take the place of the listener main and the
// integration's own page reach on that port. The ports around it, and the integration's own bind, are not affected. The refusal is the answer of a port
// something else holds (`limit`, `EADDRINUSE`), never one that says a port is held for an integration.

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

describe('a port an integration declares is listened on by that integration alone', () => {
  it.each([['a site', APP], ['another integration', PEER]])('refuses %s the declared port, local or network, plain or secure, and opens no listener', async (_who, holder) => {
    const listen = vi.fn(async () => okListenedServer())
    const listenSecure = vi.fn(async () => okListenedSecureServer())
    const broker = await holders({ listen: skippingTaken.listen(listen), listenSecure: skippingTaken.listenSecure(listenSecure) })

    for (const scope of ['local', 'network'] as const) {
      expect((await rejection(broker.net.listen(holder, { port: DECLARED, scope }))).code).toBe('limit')
      expect((await rejection(broker.net.listenSecure(holder, { port: DECLARED, scope, ...TLS }))).code).toBe('limit')
    }
    expect(listen).not.toHaveBeenCalled()
    expect(listenSecure).not.toHaveBeenCalled()
  })

  it('serves the declaring integration its own port, and every caller the ports next to it and any free port', async () => {
    // A listener lands where its ranges start: on the declared port when that is the port named, on a free one when the call names none.
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = await holders({ listen })

    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    for (const holder of [APP, NODE, PEER]) {
      await broker.net.listen(holder, { port: DECLARED + 1, scope: 'local' })
      await broker.net.listen(holder, { port: 0, scope: 'local' })
    }
    expect(listen).toHaveBeenCalledTimes(7)
  })

  it('serves the port to the other integrations of the declaring package (the same origin) as to the declaring one, and still refuses an integration of another origin', async () => {
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo }))
    const broker = await holders({ listen: skippingTaken.listen(listen) })

    await broker.net.listen(SIBLING, { port: DECLARED, scope: 'local' })
    expect(listen).toHaveBeenCalledTimes(1)
    expect((await rejection(broker.net.listen(PEER, { port: DECLARED, scope: 'local' }))).code).toBe('limit')
    expect(listen).toHaveBeenCalledTimes(1)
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

// Port 0 is any port in the granted ranges, picked at random, so a call that names no port can still land on the one an integration declares: the
// listener is then closed and refused as a named held port is, and the declaring integration is given it.
describe('a listener that asks for any port is not left on a port an integration declares', () => {
  it.each([['a site', APP], ['another integration', PEER]])('closes %s\'s listener and refuses it, local or network, plain or secure', async (_who, holder) => {
    for (const scope of ['local', 'network'] as const) {
      const destroy = vi.fn()
      const secureDestroy = vi.fn()
      const listen = landing(destroy)
      const listenSecure = vi.fn(async () => okListenedSecureServer({ localPort: DECLARED, destroy: secureDestroy }))
      const broker = await holders({ listen, listenSecure })

      expect((await rejection(broker.net.listen(holder, { port: 0, scope }))).code).toBe('limit')
      expect((await rejection(broker.net.listenSecure(holder, { port: 0, scope, ...TLS }))).code).toBe('limit')
      expect(destroy, 'the listener the pick opened is closed').toHaveBeenCalledTimes(1)
      expect(secureDestroy).toHaveBeenCalledTimes(1)
    }
  })

  it('gives the declaring integration the port it declared, and opens nothing it must close', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: landing(destroy) })
    expect((await broker.net.listen(NODE, { port: 0, scope: 'local' })).localPort).toBe(DECLARED)
    expect(destroy).not.toHaveBeenCalled()
  })

  it('refuses a listener a host opens through its own route as it refuses one the broker opens', async () => {
    const destroy = vi.fn()
    const broker = await holders({ listen: landing(destroy) })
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

// A caller that holds a range can learn from a denied bind inside it only that the port is held, so a held port is answered as an operating system answers a port
// something else listens on: the code, the words and the platform code of the real answer, which no refusal of a grant shares. A caller then cannot tell the
// ports installed integrations declare from ports another program holds.
describe('a refusal of a held port reads as a port in use', () => {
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

  it('has the code, the words and the platform code of the answer a real program holding the port gets, named or landed on, plain or secure', async () => {
    const real = await realAnswer()
    expect(real.tcp.code, 'a port a program holds is a limit').toBe('limit')
    expect(real.tcp.platformCode).toBe('EADDRINUSE')
    const broker = await holders({ listen: landing(), listenSecure: vi.fn(async () => okListenedSecureServer({ localPort: DECLARED })) })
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

// A port becomes held when an integration is installed or updated to declare it, which can be after another principal opened a listener there: the
// registry tells the broker, which ends every other principal's listener on a port that is now held for someone else.
describe('a port that becomes held ends the listeners other principals already have on it', () => {
  function declaring () {
    const declared: Array<{ principal: string, lo: number, hi: number }> = []
    const subscribers = new Set<() => void>()
    return {
      ownLoopbackPort: ownLoopbackPortCheck({ verifier: () => new Set(), nodes: () => new Set(), declared: () => declared, routeFront: () => false }),
      heldPortsChanged: (listener: () => void) => { subscribers.add(listener); return () => { subscribers.delete(listener) } },
      declare: (principal: string, lo: number, hi = lo) => {
        declared.push({ principal, lo, hi })
        for (const listener of [...subscribers]) listener()
      }
    }
  }

  it('ends the listeners of a site and of another integration on it, plain and secure, and keeps the declaring integration\'s own and every other port', async () => {
    const world = declaring()
    const opened: Array<{ port: number, destroy: ReturnType<typeof vi.fn> }> = []
    const open = (port: number) => { const destroy = vi.fn(); opened.push({ port, destroy }); return destroy }
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const listenSecure = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedSecureServer({ localPort: ranges[0]!.lo, destroy: open(ranges[0]!.lo) }))
    const broker = await holders({ listen, listenSecure, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })

    const site = await broker.net.listen(APP, { port: DECLARED, scope: 'local' })
    await broker.net.listenSecure(PEER, { port: DECLARED, scope: 'local', ...TLS })
    await broker.net.listen(PEER, { port: DECLARED + 1, scope: 'local' })
    await broker.net.listen(NODE, { port: DECLARED, scope: 'local' })
    expect(opened.map((one) => one.destroy.mock.calls.length)).toEqual([0, 0, 0, 0])

    world.declare(NODE, DECLARED)

    expect(opened.map((one) => one.destroy.mock.calls.length), 'the site\'s and the other integration\'s listeners on the port are ended, nothing else').toEqual([1, 1, 0, 0])
    await expect(site.closed, 'the site learns its listener was refused').rejects.toMatchObject({ code: 'denied' })
    // Ended once: another change of the declarations has nothing left to end.
    world.declare(NODE, DECLARED + 100)
    expect(opened.map((one) => one.destroy.mock.calls.length)).toEqual([1, 1, 0, 0])
  })

  it('keeps the listener of another integration of the declaring package, and ends the one of an integration of another origin', async () => {
    const world = declaring()
    const kept = vi.fn()
    const ended = vi.fn()
    const destroys = [kept, ended]
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy: destroys.shift() ?? vi.fn() }))
    const broker = await holders({ listen, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })
    await broker.net.listen(SIBLING, { port: DECLARED, scope: 'local' })
    await broker.net.listen(PEER, { port: DECLARED, scope: 'local' })

    world.declare(NODE, DECLARED)

    expect(kept).not.toHaveBeenCalled()
    expect(ended).toHaveBeenCalledTimes(1)
  })

  it('ends nothing when a change holds no port a listener is on', async () => {
    const world = declaring()
    const destroy = vi.fn()
    const listen = vi.fn(async (ranges: ReadonlyArray<{ lo: number }>) => okListenedServer({ localPort: ranges[0]!.lo, destroy }))
    const broker = await holders({ listen, ownLoopbackPort: world.ownLoopbackPort, heldPortsChanged: world.heldPortsChanged })
    await broker.net.listen(APP, { port: DECLARED + 1, scope: 'local' })
    world.declare(NODE, DECLARED)
    expect(destroy).not.toHaveBeenCalled()
  })
})
