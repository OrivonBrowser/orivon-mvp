import { createServer } from 'node:net'
import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedSecureServer, okListenedServer, okSecureSocket, okSocket, okUdpSocket, skippingTaken } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { noFreePort } from '../errors.js'
import type { Datagram } from '../../contracts/index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { bindTcpServer, listenTcp } from '../adapters/node-adapters.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'

// What a declaration holds, and what it does not. An installed integration's declaration lists the ports its page may use: against a dial those ports are held for it (a connection from
// another principal is answered as a connection to a closed port), and against a bind they hold nothing. A port is taken for a bind only while something really listens on it: a loopback
// listener Orivon runs, the port the broker keeps closed, or a listener (a UDP socket, for a UDP bind) of another principal. A TCP port and a UDP port of one number are two ports, as the system has them.

const X = 'integration:https://nodes.example#node'
const SIBLING = 'integration:https://nodes.example#reader'
const Y = 'integration:https://other.example#thing'
const DECLARED = 24_451
const RANGE = ['24400-24500']
const SEND = ['127.0.0.1:24400-24500', 'localhost:24400-24500']
const KEPT = 24_480
const TLS = { cert: 'CERT-PEM', key: 'KEY-PEM' }
const everyLocalPort = ['localhost:*', '127.0.0.1:*']

let closedPort: number | undefined
let declared: Array<{ principal: string, lo: number, hi: number }> = []
let changed: Array<() => void> = []
let live: Broker | undefined
const none: ReadonlySet<number> = new Set()
/** The check the browser builds: the declared ranges, and the broker's own record of who listens, read at each ask. */
const ownLoopbackPort = ownLoopbackPortCheck({
  verifier: () => new Set(),
  nodes: () => new Set(),
  declared: () => declared,
  routeFront: () => false,
  closed: () => closedPort,
  listenedByOthers: (caller) => live?.app.listenedByOthersSync(caller) ?? none,
  boundByOthers: (caller) => live?.app.boundByOthersSync(caller) ?? none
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
    broker.registerApp(holder, manifestWith({ net: { tcp: { listen: { local: RANGE }, connect: everyLocalPort }, udp: { bind: { local: RANGE }, send: SEND }, https: { connect: SEND } } }))
    await broker.grant(holder, 'https.connect', SEND)
    await broker.grant(holder, 'tcp.listen.local', RANGE)
    await broker.grant(holder, 'udp.bind.local', RANGE)
    await broker.grant(holder, 'tcp.connect', everyLocalPort)
    await broker.grant(holder, 'udp.send', SEND)
  }
  return broker
}

const refusedAsClosed = (error: { code: string, platformCode?: string }): unknown => ({ code: error.code, platformCode: error.platformCode })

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
  it.each([['listen', 'a site', APP], ['listen', 'another integration', Y], ['listenSecure', 'another integration', Y], ['udpBind', 'a site', APP], ['udpBind', 'another integration', Y]] as const)('is taken for %s by %s, as a port another program holds is, and the adapter opens nothing there', async (kind, _who, holder) => {
    const opened = vi.fn()
    const broker = await world({
      listen: skippingTaken.listen(async (ranges) => { opened(); return okListenedServer({ localPort: ranges[0]!.lo }) }),
      listenSecure: skippingTaken.listenSecure(async (ranges) => { opened(); return okListenedSecureServer({ localPort: ranges[0]!.lo }) }),
      bind: skippingTaken.bind(async (ranges) => { opened(); return okUdpSocket({ localPort: ranges[0]!.lo }) })
    })
    declare(DECLARED)
    // The declaring integration holds the port in the kind the holder asks for: a TCP listener holds no UDP port, nor a UDP socket a TCP one.
    await (kind === 'udpBind' ? broker.net.udpBind(X, { port: DECLARED }) : broker.net.listen(X, { port: DECLARED }))
    expect(opened).toHaveBeenCalledTimes(1)

    const refused = await rejection(kind === 'listen' ? broker.net.listen(holder, { port: DECLARED }) : kind === 'listenSecure' ? broker.net.listenSecure(holder, { port: DECLARED, ...TLS }) : broker.net.udpBind(holder, { port: DECLARED }))

    const busy = noFreePort('EADDRINUSE')
    expect([refused.code, refused.platformCode, refused.message]).toEqual([busy.code, busy.platformCode, busy.message])
    expect(opened, 'nothing was opened for the refused caller').toHaveBeenCalledTimes(1)
  })

  it('is taken in the kind it is held in only: a TCP listener holds no UDP port of its number, nor a UDP socket a TCP port', async () => {
    const broker = await world({
      listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })),
      listenSecure: skippingTaken.listenSecure(async (ranges) => okListenedSecureServer({ localPort: ranges[0]!.lo })),
      bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo }))
    })
    await broker.net.listen(X, { port: DECLARED })
    await broker.net.udpBind(X, { port: DECLARED + 1 })
    await broker.net.udpBind(X, { port: DECLARED + 2 })

    expect((await broker.net.udpBind(Y, { port: DECLARED })).localPort, 'UDP beside a TCP listener').toBe(DECLARED)
    expect((await broker.net.listen(Y, { port: DECLARED + 1 })).localPort, 'TCP beside a UDP socket').toBe(DECLARED + 1)
    expect((await broker.net.listenSecure(APP, { port: DECLARED + 2, ...TLS })).localPort, 'secure TCP beside a UDP socket').toBe(DECLARED + 2)
  })

  it('is not taken for the same principal in the other kind, and the integrations of a listener\'s package may hold a port beside it in its own kind', async () => {
    const broker = await world({ listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })), bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo })) })
    await broker.net.listen(X, { port: DECLARED })
    await broker.net.udpBind(X, { port: DECLARED })
    expect((await broker.net.udpBind(SIBLING, { port: DECLARED })).localPort, 'a sibling UDP socket on the number its package also holds').toBe(DECLARED)
    expect((await rejection(broker.net.udpBind(Y, { port: DECLARED }))).platformCode).toBe('EADDRINUSE')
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
  it('is answered as a dial to a closed port for every caller but the declaring integration while nothing listens there, and the declaring integration reaches it', async () => {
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

  // A name that resolves to `::1` and `127.0.0.1` is dialled on the second address once the first is refused, so a listener of another principal can come up on the port between the check and the
  // connect. The held answer is read again once the connection stands: a listener of another principal that registered meanwhile is not reached, and one of the package's own is.
  describe('that connects after a listener of another principal registered on the port while the dial ran', () => {
    /** A broker whose dial, once asked, lets `who` come up listening on the declared port, then connects to `reached`: the port was free when the dial's check ran. */
    async function squattedWhileDialling (who: string): Promise<{ readonly broker: Broker, readonly reached: ReturnType<typeof okSocket> }> {
      const reached = okSocket()
      let broker: Broker | undefined
      const arrive = async (): Promise<void> => { await broker?.net.listen(who, { port: DECLARED }) }
      broker = await world({
        listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })),
        dial: async () => { await arrive(); return reached },
        dialSecure: async () => { await arrive(); return okSecureSocket({ destroy: reached.destroy }) }
      })
      declare(DECLARED)
      return { broker, reached }
    }

    it.each([[X, '127.0.0.1'], [X, 'localhost'], [SIBLING, '127.0.0.1'], [SIBLING, 'localhost']])('is closed unread and answered as a dial to a closed port for %s dialling %s, and the squatter sees no connection', async (holder, host) => {
      const { broker, reached } = await squattedWhileDialling(Y)

      expect(refusedAsClosed(await rejection(broker.net.connect(holder, { host, port: DECLARED })))).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })

      expect(reached.destroy, 'the connection was reset before anything was written to it').toHaveBeenCalledWith('aborted')
      expect(broker.app.listenedByOthersSync(holder), 'the squatter is still the one listening').toEqual(new Set([DECLARED]))
    })

    it('is closed and answered the same for connectSecure, which has sent its handshake by then', async () => {
      const { broker, reached } = await squattedWhileDialling(Y)

      expect(refusedAsClosed(await rejection(broker.net.connectSecure(X, { host: '127.0.0.1', port: DECLARED, rejectUnauthorized: false })))).toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })

      expect(reached.destroy).toHaveBeenCalledWith('aborted')
    })

    it('is kept when the listener that registered is the declaring integration\'s package\'s', async () => {
      const { broker, reached } = await squattedWhileDialling(SIBLING)

      expect((await broker.net.connect(X, { host: '127.0.0.1', port: DECLARED })).id).toEqual(expect.any(String))
      expect(reached.destroy).not.toHaveBeenCalled()
    })
  })
})

describe('a datagram to a port another principal declares', () => {
  const sendTo = (port: number, data = new Uint8Array([7])): Datagram => ({ data, address: '127.0.0.1', port, family: 'IPv4' })

  /** Each UDP socket lands where it is asked to; `sent` is what the declaring integration's socket put on the wire, as (port, bytes). */
  async function sockets (): Promise<{ readonly broker: Broker, readonly sent: Array<[number, number]> }> {
    const sent: Array<[number, number]> = []
    const send = vi.fn(async (datagram: Datagram) => { sent.push([datagram.port, datagram.data.byteLength]); return { sent: true as const } })
    const broker = await world({
      bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo, send })),
      listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })),
      closedPort: { current: () => KEPT, taken: vi.fn() }
    })
    return { broker, sent }
  }

  it('reaches the port while nothing holds it, and is held once a UDP socket of another principal does: the datagram is dropped, an empty one goes to the port kept closed, and that socket receives nothing', async () => {
    const { broker, sent } = await sockets()
    declare(DECLARED)
    const mine = await broker.net.udpBind(X, { port: DECLARED + 10 })

    await mine.send(sendTo(DECLARED))
    expect(sent, 'nothing holds the declared port: the datagram goes there').toEqual([[DECLARED, 1]])
    sent.length = 0

    const squatter = await broker.net.udpBind(Y, { port: DECLARED })
    expect(await mine.send(sendTo(DECLARED))).toEqual({ sent: true })
    expect(sent, 'held: the payload never leaves, an empty datagram goes to the port kept closed').toEqual([[KEPT, 0]])
    expect(squatter.id).toEqual(expect.any(String))

    sent.length = 0
    await squatter.close()
    await mine.send(sendTo(DECLARED))
    expect(sent, 'the socket is gone: the declared port is the integration\'s again').toEqual([[DECLARED, 1]])
  })

  it('is held for the integrations of the declaring package too', async () => {
    const { broker, sent } = await sockets()
    declare(DECLARED)
    const sibling = await broker.net.udpBind(SIBLING, { port: DECLARED + 10 })
    await broker.net.udpBind(Y, { port: DECLARED })

    await sibling.send(sendTo(DECLARED))

    expect(sent).toEqual([[KEPT, 0]])
  })

  it('reaches the declaring integration\'s own UDP socket on its port, and its package\'s', async () => {
    const { broker, sent } = await sockets()
    declare(DECLARED, DECLARED + 1)
    const mine = await broker.net.udpBind(X, { port: DECLARED })
    await broker.net.udpBind(SIBLING, { port: DECLARED + 1 })

    await mine.send(sendTo(DECLARED))
    await mine.send(sendTo(DECLARED + 1))

    expect(sent).toEqual([[DECLARED, 1], [DECLARED + 1, 1]])
  })

  it('is not held by a TCP listener of another principal on the same number, and a connection is not held by a UDP socket of another principal on it', async () => {
    const sent: Array<[number, number]> = []
    const dial = vi.fn(async () => okSocket())
    const broker = await world({
      dial,
      bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo, send: async (datagram) => { sent.push([datagram.port, datagram.data.byteLength]); return { sent: true as const } } })),
      listen: skippingTaken.listen(async (ranges) => okListenedServer({ localPort: ranges[0]!.lo })),
      closedPort: { current: () => KEPT, taken: vi.fn() }
    })
    declare(DECLARED, DECLARED + 1)
    const mine = await broker.net.udpBind(X, { port: DECLARED + 10 })
    await broker.net.listen(Y, { port: DECLARED })
    await broker.net.udpBind(Y, { port: DECLARED + 1 })

    await mine.send(sendTo(DECLARED))
    expect(sent, 'a TCP listener of another principal on the number: the datagram goes there').toEqual([[DECLARED, 1]])
    expect((await broker.net.connect(X, { host: '127.0.0.1', port: DECLARED + 1 })).id, 'a UDP socket of another principal on the number: the connection goes there').toEqual(expect.any(String))
    expect(dial).toHaveBeenCalledTimes(1)
    expect(refusedAsClosed(await rejection(broker.net.connect(X, { host: '127.0.0.1', port: DECLARED }))), 'and the TCP listener itself holds its own port').toEqual({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
  })
})

// A UDP socket is recorded until its socket has closed: a routed socket closes its route's channel before it closes the bound socket, and for that while the port is still bound.
describe('a UDP socket of another principal that is closing', () => {
  const sendTo = (port: number): Datagram => ({ data: new Uint8Array([7]), address: '127.0.0.1', port, family: 'IPv4' })

  /** The socket on the declared port takes `closing` to close; every other socket closes at once. `started` is settled when its teardown has begun. */
  async function closingSocket (closing: () => Promise<void>, started: () => void): Promise<{ readonly broker: Broker, readonly sent: Array<[number, number]> }> {
    const sent: Array<[number, number]> = []
    const send = vi.fn(async (datagram: Datagram) => { sent.push([datagram.port, datagram.data.byteLength]); return { sent: true as const } })
    const broker = await world({
      bind: skippingTaken.bind(async (ranges) => okUdpSocket({ localPort: ranges[0]!.lo, send, destroy: ranges[0]!.lo === DECLARED ? vi.fn(async () => { started(); await closing() }) : vi.fn() })),
      closedPort: { current: () => KEPT, taken: vi.fn() }
    })
    declare(DECLARED)
    return { broker, sent }
  }

  it.each(['close', 'abort', 'fail'] as const)('keeps its port taken and held against the declaring integration\'s datagrams until the socket has closed, ending by %s, and frees it then', async (how) => {
    let finish = (): void => {}
    const closing = new Promise<void>((resolve) => { finish = resolve })
    let begun = (): void => {}
    const teardown = new Promise<void>((resolve) => { begun = resolve })
    const { broker, sent } = await closingSocket(async () => { await closing }, begun)
    const mine = await broker.net.udpBind(X, { port: DECLARED + 10 })
    const squatter = await broker.net.udpBind(Y, { port: DECLARED })

    let ended: Promise<unknown>
    if (how === 'close') ended = squatter.close()
    else {
      ended = squatter.closed.catch(() => {})
      if (how === 'abort') squatter.abort()
      else squatter.fail('unreachable')
    }
    await teardown

    expect(broker.app.boundByOthersSync(X).has(DECLARED), 'the socket is still bound, so the port is still recorded').toBe(true)
    expect((await rejection(broker.net.udpBind(APP, { port: DECLARED }))).platformCode, 'and still taken').toBe('EADDRINUSE')
    expect(await mine.send(sendTo(DECLARED))).toEqual({ sent: true })
    expect(sent, 'a datagram of the declaring integration is still held: an empty one goes to the port kept closed').toEqual([[KEPT, 0]])

    finish()
    await ended

    await vi.waitFor(() => { expect(broker.app.boundByOthersSync(X).has(DECLARED), 'closed, so no longer recorded').toBe(false) })
    sent.length = 0
    await mine.send(sendTo(DECLARED))
    expect(sent, 'and the declared port is the integration\'s again').toEqual([[DECLARED, 1]])
  })

  it('is forgotten even when its socket fails to close', async () => {
    const { broker } = await closingSocket(async () => { throw new Error('the socket would not close') }, () => {})
    const squatter = await broker.net.udpBind(Y, { port: DECLARED })

    await squatter.close().catch(() => {})
    await squatter.closed.catch(() => {})

    await vi.waitFor(() => { expect(broker.app.boundByOthersSync(X).has(DECLARED)).toBe(false) })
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
