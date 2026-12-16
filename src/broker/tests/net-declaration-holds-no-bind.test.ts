import { createServer } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer, okListenedServer, okSocket, okUdpSocket, skippingTaken } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { noFreePort } from '../errors.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { bindTcpServer, listenTcp } from '../adapters/node-adapters.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// What a declaration holds, and what it does not. An installed integration's declaration lists the ports its page may use: against a dial those ports are held for it (a connection from
// another principal is answered as a connection to a closed port), and against a bind they hold nothing. A port is taken for a bind only while something really listens on it: a loopback
// listener Orivon runs, the port the broker keeps closed, or a listener of another principal.

const X = 'integration:https://nodes.example#node'
const SIBLING = 'integration:https://nodes.example#reader'
const Y = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = ['24400-24500']
const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
const everyLocalPort = ['localhost:*', '127.0.0.1:*']

let closedPort: number | undefined
let declared: Array<{ principal: string, lo: number, hi: number }> = []
let changed: Array<() => void> = []
let live: Broker | undefined
/** The check the browser builds: the declared ranges, and the broker's own record of who listens, read at each ask. */
const ownLoopbackPort = ownLoopbackPortCheck({
  verifier: () => new Set(),
  nodes: () => new Set(),
  declared: () => declared,
  routeFront: () => false,
  closed: () => closedPort,
  listenedByOthers: (caller) => live?.app.listenedByOthersSync(caller) ?? new Set()
})

/** X declares its range as an installed integration does, and the registry tells the broker. */
function declare (lo: number, hi = lo): void {
  declared.push({ principal: X, lo, hi })
  for (const listener of [...changed]) listener()
}

async function world (deps: Partial<CreateBrokerOptions> = {}): Promise<Broker> {
  closedPort = undefined
  declared = []
  changed = []
  const broker = createBroker(baseDeps({
    ownLoopbackPort,
    heldPortsChanged: (listener) => { changed.push(listener); return () => { changed = changed.filter((one) => one !== listener) } },
    ...deps
  }))
  live = broker
  for (const holder of [APP, X, SIBLING, Y]) {
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: RANGE }, connect: everyLocalPort }, udp: { bind: { local: RANGE } } } }))
    await broker.grant(holder, 'tcp.listen.local', RANGE)
    await broker.grant(holder, 'udp.bind.local', RANGE)
    await broker.grant(holder, 'tcp.connect', everyLocalPort)
  }
  return broker
}

/** A listener lands on the first port of the ranges asked for that is not taken, as the real adapters' bind loops do. */
const landsOnFree = <T>(open: (port: number) => T) => async (ranges: ReadonlyArray<{ lo: number, hi: number }>, _signal: unknown, _scope: unknown, ...rest: unknown[]): Promise<T> => {
  const taken = rest[rest.length - 1] as ((port: number) => boolean) | undefined
  for (const { lo, hi } of ranges) for (let port = lo; port <= hi; port += 1) if (taken?.(port) !== true) return open(port)
  throw noFreePort('EADDRINUSE')
}

describe('a port in a declared range that nothing listens on', () => {
  it.each([['a site', APP], ['another integration', Y]])('is bound for %s by listen, listenSecure and udpBind', async (_who, holder) => {
    const broker = await world({
      listen: landsOnFree((port) => okListenedServer({ localPort: port })),
      listenSecure: landsOnFree((port) => okListenedSecureServer({ localPort: port })) as CreateBrokerOptions['listenSecure'],
      bind: landsOnFree((port) => okUdpSocket({ localPort: port }))
    })
    declare(DECLARED, DECLARED + 5)

    const plain = await broker.net.listen(holder, { port: DECLARED })
    const secure = await broker.net.listenSecure(holder, { port: DECLARED + 1, ...TLS })
    const datagram = await broker.net.udpBind(holder, { port: DECLARED + 2 })

    expect([plain.localPort, secure.localPort, datagram.localPort]).toEqual([DECLARED, DECLARED + 1, DECLARED + 2])
  })
})

describe('a port a listener really runs on', () => {
  it.each([['listen', 'a site', APP], ['listen', 'another integration', Y], ['listenSecure', 'another integration', Y], ['udpBind', 'a site', APP]] as const)('is taken for %s by %s, as a port another program holds is, and the adapter opens nothing there', async (kind, _who, holder) => {
    const opened = vi.fn()
    const broker = await world({
      listen: skippingTaken.listen(async (ranges) => { opened(); return okListenedServer({ localPort: ranges[0]!.lo }) }),
      listenSecure: skippingTaken.listenSecure(async (ranges) => { opened(); return okListenedSecureServer({ localPort: ranges[0]!.lo }) }),
      bind: skippingTaken.bind(async (ranges) => { opened(); return okUdpSocket({ localPort: ranges[0]!.lo }) })
    })
    declare(DECLARED)
    await broker.net.listen(X, { port: DECLARED })
    expect(opened).toHaveBeenCalledTimes(1)

    const refused = await rejection(kind === 'listen' ? broker.net.listen(holder, { port: DECLARED }) : kind === 'listenSecure' ? broker.net.listenSecure(holder, { port: DECLARED, ...TLS }) : broker.net.udpBind(holder, { port: DECLARED }))

    const busy = noFreePort('EADDRINUSE')
    expect([refused.code, refused.platformCode, refused.message]).toEqual([busy.code, busy.platformCode, busy.message])
    expect(opened, 'nothing was opened for the refused caller').toHaveBeenCalledTimes(1)
  })

  it('is taken for another principal whether or not any integration declared it, and is free beside it', async () => {
    const broker = await world({ listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })) })
    declare(DECLARED)
    await broker.net.listen(X, { port: DECLARED + 20 })

    const refused = await rejection(broker.net.listen(Y, { port: DECLARED + 20 }))

    expect([refused.code, refused.platformCode]).toEqual(['limit', 'EADDRINUSE'])
    expect((await broker.net.listen(Y, { port: DECLARED + 21 })).localPort, 'the port beside it').toBe(DECLARED + 21)
  })

  it('reads as a real program holding the port does: the same code, words and platform code', async () => {
    const holder = createServer()
    await new Promise<void>((resolve) => { holder.listen(0, '127.0.0.1', resolve) })
    const port = (holder.address() as { port: number }).port
    const real = await bindTcpServer([{ lo: port, hi: port }], new AbortController().signal, 'local').then(() => undefined, (error: unknown) => error as Error & { code?: string, platformCode?: string })
    await new Promise<void>((resolve) => { holder.close(() => { resolve() }) })

    const broker = createBroker(baseDeps({ listen: listenTcp }))
    for (const principal of [X, Y]) {
      broker.registerApp(principal, manifestWith({ net: { tcp: { listen: { local: [String(port)] } } } }))
      await broker.grant(principal, 'tcp.listen.local', [String(port)])
    }
    const first = await broker.net.listen(X, { port })
    const refused = await rejection(broker.net.listen(Y, { port }))
    await first.close()

    expect(real?.code, 'a port a program holds is a limit').toBe('limit')
    expect([refused.code, refused.platformCode, refused.message]).toEqual([real?.code, real?.platformCode, real?.message])
  })

  it('is not taken for the integrations of the listener\'s own package on another protocol, as it is for every other principal', async () => {
    const broker = await world({ listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })), bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo })) })
    await broker.net.listen(X, { port: DECLARED })

    expect((await broker.net.udpBind(SIBLING, { port: DECLARED })).localPort).toBe(DECLARED)
    expect((await rejection(broker.net.udpBind(Y, { port: DECLARED }))).platformCode).toBe('EADDRINUSE')
  })

  it('is free again once its listener is closed', async () => {
    const broker = await world({ listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })) })
    const first = await broker.net.listen(X, { port: DECLARED })
    await rejection(broker.net.listen(Y, { port: DECLARED }))
    await first.close()
    expect((await broker.net.listen(Y, { port: DECLARED })).localPort).toBe(DECLARED)
  })
})

describe('the port the broker keeps closed', () => {
  const CLOSED = 24_461
  it.each(['listen', 'listenSecure', 'udpBind'] as const)('is taken by %s for every caller, the integration whose declared range covers it included', async (kind) => {
    const opened = vi.fn()
    const broker = await world({
      listen: skippingTaken.listen(async (ranges) => { opened(); return okListenedServer({ localPort: ranges[0]!.lo }) }),
      listenSecure: skippingTaken.listenSecure(async (ranges) => { opened(); return okListenedSecureServer({ localPort: ranges[0]!.lo }) }),
      bind: skippingTaken.bind(async (ranges) => { opened(); return okUdpSocket({ localPort: ranges[0]!.lo }) })
    })
    declare(24_400, 24_500)
    closedPort = CLOSED

    for (const holder of [APP, X, Y]) {
      const refused = await rejection(kind === 'listen' ? broker.net.listen(holder, { port: CLOSED }) : kind === 'listenSecure' ? broker.net.listenSecure(holder, { port: CLOSED, ...TLS }) : broker.net.udpBind(holder, { port: CLOSED }))
      expect(refused, holder).toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    }
    expect(opened).not.toHaveBeenCalled()
  })
})

describe('a dial to a port another principal declares', () => {
  const refusedAsClosed = (error: { code: string, platformCode?: string }): unknown => ({ code: error.code, platformCode: error.platformCode })

  it('is answered as a dial to a closed port while nothing listens there, as before, and the declaring integration reaches it', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await world({ dial })
    declare(DECLARED)

    for (const holder of [APP, Y]) expect(refusedAsClosed(await rejection(broker.net.connect(holder, { host: '127.0.0.1', port: DECLARED }))), holder).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(dial).not.toHaveBeenCalled()
    expect((await broker.net.connect(X, { host: '127.0.0.1', port: DECLARED })).id).toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it('is still answered as a dial to a closed port when another principal has taken the port, so the declaration keeps every other caller off it', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await world({ dial, listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })) })
    declare(DECLARED)
    await broker.net.listen(Y, { port: DECLARED })

    expect(refusedAsClosed(await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: DECLARED })))).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(dial).not.toHaveBeenCalled()
  })

  it('is answered as a dial to a closed port for the declaring integration and its package too while a listener of another principal holds the port, and that listener sees no connection', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await world({ dial, listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })) })
    declare(DECLARED)
    const squatter = await broker.net.listen(Y, { port: DECLARED })

    for (const holder of [X, SIBLING]) {
      for (const host of ['127.0.0.1', 'localhost']) {
        expect(refusedAsClosed(await rejection(broker.net.connect(holder, { host, port: DECLARED }))), `${holder} ${host}`).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
      }
    }
    expect(dial, 'no connection was made to the port').not.toHaveBeenCalled()
    expect(squatter.id).toEqual(expect.any(String))

    await squatter.close()
    expect((await broker.net.connect(X, { host: '127.0.0.1', port: DECLARED })).id, 'the port is the declaring integration\'s again once the listener is gone').toEqual(expect.any(String))
  })

  it('reaches a listener of the declaring integration, and of its package, for both', async () => {
    const dial = vi.fn(async () => okSocket())
    const broker = await world({ dial, listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })) })
    declare(DECLARED, DECLARED + 1)
    await broker.net.listen(X, { port: DECLARED })
    await broker.net.listen(SIBLING, { port: DECLARED + 1 })

    for (const holder of [X, SIBLING]) {
      for (const port of [DECLARED, DECLARED + 1]) expect((await broker.net.connect(holder, { host: '127.0.0.1', port })).id, `${holder} ${String(port)}`).toEqual(expect.any(String))
    }
    expect(dial).toHaveBeenCalledTimes(4)
  })
})

describe('an integration installed with a declaration over a port another principal listens on', () => {
  it('leaves that listener open, the listener of a site and of another integration, plain and secure', async () => {
    const destroyed = vi.fn()
    const broker = await world({
      listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo, destroy: destroyed })),
      listenSecure: skippingTaken.listenSecure(async (ranges) => okListenedSecureServer({ localPort: ranges[0]!.lo, destroy: destroyed }))
    })
    await broker.net.listen(APP, { port: DECLARED })
    await broker.net.listenSecure(Y, { port: DECLARED + 1, ...TLS })
    const heard = new Set(broker.app.listenedPortsSync())

    declare(DECLARED, DECLARED + 1)

    expect(destroyed).not.toHaveBeenCalled()
    expect(broker.app.listenedPortsSync()).toEqual(heard)
    expect([...broker.app.listenedPortsSync()].sort()).toEqual([DECLARED, DECLARED + 1])
  })
})
