import { describe, expect, it, vi } from 'vitest'
import { LIMITS } from '../../contracts/index.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket, okUdpSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { fail } from '../errors.js'
import { datagramTo, recordedRoute, routedBroker, registerAndGrant } from './net-route.test-helpers.js'
import type { Broker, CreateBrokerOptions, Dial, DialSecure } from '../broker-contracts.js'
import type { ClosedPort } from '../broker-options.js'

// A connection to a port held for another principal is dialled at the port the broker keeps closed, on the same addresses by the same call and inside the same in-flight slot, so the system
// gives the code, the words and the time of any closed port; a dial that connects there means something took the port, and it answers what a closed port answers. These tests drive the
// broker with stub dependencies; `net-held-port-timing.test.ts` runs the real dials against real sockets.

const OWN_PORT = 23456
const OTHER_PORT = 23457
const KEPT = 23999
const RANGE = '20000-32767'

const ownLoopbackPort: NonNullable<CreateBrokerOptions['ownLoopbackPort']> = (port) => port === OWN_PORT

/** A port kept closed that is picked (`KEPT`, or `null` for one that is not yet), and records each report that a dial to it connected. */
function keptPort (port: number | null = KEPT): ClosedPort & { readonly taken: ReturnType<typeof vi.fn<(port: number) => void>> } {
  return { current: () => port ?? undefined, taken: vi.fn<(port: number) => void>() }
}

const seenByThePage = (error: { code: string, message: string, platformCode?: string, handleId?: string }): Record<string, unknown> =>
  ({ code: error.code, message: error.message, platformCode: error.platformCode, handleId: error.handleId })

// The stubs word a failure as the adapters do, naming the address and the port they were dialled at, so a port kept closed that reaches a page's words is seen.
const refusedBy = (code: string): Dial => async (addresses, port) => { throw fail('unreachable', `could not connect to ${addresses[0] ?? ''}:${String(port)}`, undefined, code) }
const refusedRaw = (code: string): Dial => async (addresses, port) => { throw Object.assign(new Error(`connect ${code} ${addresses[0] ?? ''}:${String(port)}`), { code, syscall: 'connect' }) }
const refusedRawSecure = (code: string): DialSecure => async (target) => { throw Object.assign(new Error(`connect ${code} ${target.host}:${String(target.port)}`), { code, syscall: 'connect' }) }
const timedOut: Dial = async (_addresses, port) => { throw fail('timeout', `connecting to port ${String(port)} exceeded 30000ms`) }
const timedOutSecure: DialSecure = async (target) => { throw fail('timeout', `connecting to ${target.host}:${String(target.port)} exceeded 30000ms`) }

async function brokerWith (deps: Partial<CreateBrokerOptions>, options: { patterns?: readonly string[], concurrentSockets?: number, router?: readonly string[] } = {}): Promise<Broker> {
  const router = options.router ?? ['49152-65151']
  const tcp = options.patterns ?? [`127.0.0.1:${RANGE}`, `[::1]:${RANGE}`, `localhost:${RANGE}`, `0.0.0.0:${RANGE}`]
  const https = [`localhost:${RANGE}`, `127.0.0.1:${RANGE}`]
  const broker = createBroker(baseDeps(deps))
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: tcp, router }, https: { connect: https }, ...(options.concurrentSockets === undefined ? {} : { concurrentSockets: options.concurrentSockets }) } }))
  await broker.grant(APP, 'tcp.connect', tcp)
  await broker.grant(APP, 'tcp.router', router)
  await broker.grant(APP, 'https.connect', https)
  return broker
}

function settle (): Promise<void> { return new Promise((resolve) => { setTimeout(resolve, 0) }) }

describe('a connection to a held port is dialled at the port kept closed', () => {
  it.each(['127.0.0.1', '::1', 'localhost'])('answers %s on a held port with the dial of the port kept closed, the same call as a closed port gets', async (host) => {
    const dial = vi.fn<Dial>(refusedBy('ECONNREFUSED'))
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort: keptPort() })

    await rejection(broker.net.connect(APP, { host, port: OTHER_PORT }))
    await rejection(broker.net.connect(APP, { host, port: OWN_PORT }))

    const [closed, held] = dial.mock.calls
    expect(dial).toHaveBeenCalledTimes(2)
    expect(held?.[0]).toEqual(closed?.[0])
    expect([closed?.[1], held?.[1]]).toEqual([OTHER_PORT, KEPT])
    expect(held?.[2]).toBeInstanceOf(AbortSignal)
    expect(held).toHaveLength(closed?.length ?? -1)
    expect(dial.mock.calls.some((call) => call[1] === OWN_PORT)).toBe(false)
  })

  it('dials from the local port a caller names as it does for a closed port, so the port kept closed is dialled from it', async () => {
    const dial = vi.fn<Dial>(refusedBy('ECONNREFUSED'))
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort: keptPort() })

    await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT, localPort: 50_000 }))
    await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT, localPort: 50_000 }))

    expect(dial.mock.calls.map((call) => [call[1], call[3]])).toEqual([[OTHER_PORT, 50_000], [KEPT, 50_000]])
  })

  it('dials the stand-in of a test build as it does for a closed port, at the port kept closed', async () => {
    const dial = vi.fn<Dial>(refusedBy('ECONNREFUSED'))
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort: keptPort(), testServer: (server) => server === `localhost:${String(OWN_PORT)}` ? 31_000 : server === `localhost:${String(OTHER_PORT)}` ? 31_001 : undefined })

    await rejection(broker.net.connect(APP, { host: 'localhost', port: OTHER_PORT }))
    await rejection(broker.net.connect(APP, { host: 'localhost', port: OWN_PORT }))

    expect(dial.mock.calls.map((call) => [call[0], call[1]])).toEqual([[['127.0.0.1'], 31_001], [['127.0.0.1'], KEPT]])
  })

  // The words, the code and the system's word of the refusal are the system's own, forwarded as a real dial's are: a held port and a closed one cannot differ in any field a page reads.
  it.each([
    ['a refusal worded by the adapter', refusedBy('ECONNREFUSED')],
    ['a refusal of the system, raw', refusedRaw('ECONNREFUSED')],
    ['an unbound address, worded by the adapter', refusedBy('EADDRNOTAVAIL')],
    ['an unreachable network, raw', refusedRaw('ENETUNREACH')],
    ['a timeout', timedOut],
    ['a revoked grant', async () => { throw fail('revoked', 'the dial was abandoned') }]
  ])('answers a held port and a closed port alike for %s, in every field a page reads', async (_what, refuse) => {
    for (const host of ['127.0.0.1', 'localhost']) {
      const broker = await brokerWith({ dial: refuse, ownLoopbackPort, closedPort: keptPort() })
      const closed = await rejection(broker.net.connect(APP, { host, port: OTHER_PORT }))
      const held = await rejection(broker.net.connect(APP, { host, port: OWN_PORT }))
      expect(seenByThePage(held)).toEqual(seenByThePage(closed))
    }
  })

  // A name that also resolves a remote address: the port kept closed is dialled on the addresses that reach this computer alone, so nothing is sent to the remote one, at that port or any.
  it.each([
    ['127.0.0.1 first', ['127.0.0.1', '93.184.216.34']],
    ['the remote address first', ['93.184.216.34', '127.0.0.1']],
    ['both loopback families and a remote one', ['127.0.0.1', '::1', '2606:2800:220:1:248:1893:25c8:1946']]
  ])('dials a held port of a name answering %s on the addresses that reach this computer only', async (_what, answers) => {
    const dial = vi.fn<Dial>(refusedBy('ECONNREFUSED'))
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort, closedPort: keptPort(), resolve: async () => answers }))
    const patterns = [`127.0.0.1:${RANGE}`, `[::1]:${RANGE}`, `evil.example:${String(OWN_PORT)}`, `93.184.216.34:${String(OWN_PORT)}`, `[2606:2800:220:1:248:1893:25c8:1946]:${String(OWN_PORT)}`]
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: patterns } } }))
    await broker.grant(APP, 'tcp.connect', patterns)

    const held = await rejection(broker.net.connect(APP, { host: 'evil.example', port: OWN_PORT }))

    for (const [addresses, port] of dial.mock.calls) {
      expect(port).toBe(KEPT)
      expect(addresses.every((address) => address === '127.0.0.1' || address === '::1')).toBe(true)
    }
    expect(dial.mock.calls.length).toBeLessThanOrEqual(1)
    expect([held.code, held.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
  })

  // A holder of `tcp.router` can name the port kept closed as the local end of its dial, and the system connects a dial from a port to the same port to itself where nothing listens.
  it('does not move the port kept closed for a connection that connected to itself, and closes it and answers as a closed port does', async () => {
    const destroy = vi.fn()
    const closedPort = keptPort()
    const dial = vi.fn<Dial>(async (_addresses, port) => okSocket({ destroy, localPort: port, remotePort: port, remoteAddress: '127.0.0.1' }))
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort }, { router: [RANGE] })

    const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT, localPort: KEPT }))

    expect(dial.mock.calls[0]?.[3]).toBe(KEPT)
    expect(seenByThePage(error)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
    expect(destroy).toHaveBeenCalledWith('aborted')
    expect(closedPort.taken).not.toHaveBeenCalled()
  })

  it('moves the port kept closed for a connection that reached something else, even from the local port a caller named', async () => {
    const closedPort = keptPort()
    const broker = await brokerWith({ dial: async () => okSocket({ localPort: KEPT, remotePort: 54_000 }), ownLoopbackPort, closedPort }, { router: [RANGE] })

    await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT, localPort: KEPT }))

    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
  })

  // A closed loopback port never leaves a connection unanswered, so a dial of the port kept closed that gives up waiting means something took it and holds the connection. Its words name no port,
  // and a closed port's own timeout is worded the same way, so the two cannot be told apart.
  it('takes a dial of the port kept closed that gave up waiting for a port something took, and words it without the port', async () => {
    const closedPort = keptPort()
    const broker = await brokerWith({ dial: timedOut, ownLoopbackPort, closedPort })

    const closed = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT }))
    expect(closedPort.taken).not.toHaveBeenCalled()
    const held = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))

    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
    expect(held.code).toBe('timeout')
    expect(`${held.message} ${closed.message}`).not.toMatch(/\d{4,}/)
    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
  })

  it('reports the system\'s own word of the dial of the port kept closed, and never the answer of a refusal it did not see', async () => {
    const broker = await brokerWith({ dial: refusedBy('EADDRNOTAVAIL'), ownLoopbackPort, closedPort: keptPort() })

    const held = await rejection(broker.net.connect(APP, { host: '::1', port: OWN_PORT }))

    expect([held.code, held.message, held.platformCode]).toEqual(['unreachable', 'the network operation failed', 'EADDRNOTAVAIL'])
  })

  it('holds the origin\'s in-flight slot while the dial of a held port is pending, as a dial to a closed port does', async () => {
    const started: number[] = []
    const dial: Dial = async (_addresses, port) => { started.push(port); return await new Promise(() => {}) }
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort: keptPort() })
    for (let i = 0; i < LIMITS.inFlightOperations; i += 1) broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }).catch(() => {})
    await settle()
    expect(started).toHaveLength(LIMITS.inFlightOperations)
    expect(new Set(started)).toEqual(new Set([KEPT]))

    broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT }).catch(() => {})
    await settle()

    // The call past the budget waits for a slot, as it does beside pending dials to a closed port: it has not started.
    expect(started).toHaveLength(LIMITS.inFlightOperations)
  })

  it('answers revoked when the grant is withdrawn while the dial of a held port is pending', async () => {
    const dial: Dial = async (_addresses, _port, signal) => await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => { reject(new Error('aborted')) }, { once: true }) })
    const broker = createBroker(baseDeps({ dial, ownLoopbackPort, closedPort: keptPort() }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: [`127.0.0.1:${RANGE}`] } } }))
    const granted = await broker.grant(APP, 'tcp.connect', [`127.0.0.1:${RANGE}`])
    const pending = rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))
    await settle()

    await broker.revoke(APP, granted.id)

    expect((await pending).code).toBe('revoked')
  })

  it('closes a connection the port kept closed accepted, picks another port, and answers as a closed port does', async () => {
    const destroy = vi.fn()
    const closedPort = keptPort()
    const broker = await brokerWith({ dial: async () => okSocket({ destroy }), ownLoopbackPort, closedPort }, { concurrentSockets: 1 })

    const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))

    expect(seenByThePage(error)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
    expect(destroy).toHaveBeenCalledWith('aborted')
    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
    // The accepted connection registered no handle: the origin's one socket is still free.
    expect((await broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT })).id).toEqual(expect.any(String))
  })

  it.each([
    ['no port kept closed is given', undefined],
    ['none is picked yet', keptPort(null)]
  ])('refuses a held port at once as it did before, dialling nothing, when %s', async (_why, closedPort) => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort, ...(closedPort === undefined ? {} : { closedPort }) })

    const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))

    expect(seenByThePage(error)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
    expect(dial).not.toHaveBeenCalled()
  })

  it('does not dial the port kept closed for a port that is not held, nor ask for it', async () => {
    const closedPort = { current: vi.fn(() => KEPT), taken: vi.fn() }
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort })

    await broker.net.connect(APP, { host: '127.0.0.1', port: OTHER_PORT })

    expect(dial.mock.calls[0]?.[1]).toBe(OTHER_PORT)
    expect(closedPort.current).not.toHaveBeenCalled()
  })

  it('judges a grant that does not cover the address before the port kept closed: it is denied and nothing is dialled', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith({ dial, ownLoopbackPort, closedPort: keptPort() }, { patterns: ['127.0.0.1:20000-23000'] })

    expect((await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: OWN_PORT }))).code).toBe('denied')
    expect(dial).not.toHaveBeenCalled()
  })
})

describe('a datagram to a held port is reported as one to a closed port is, and dropped', () => {
  it('reports it sent, as a datagram to a port nothing listens on is, and delivers nothing', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }), ownLoopbackPort }))
    broker.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [RANGE] }, send: [`127.0.0.1:${RANGE}`] } } }))
    await broker.grant(APP, 'udp.bind.local', [RANGE])
    await broker.grant(APP, 'udp.send', [`127.0.0.1:${RANGE}`])
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })

    expect(await socket.send(datagramTo('127.0.0.1', OTHER_PORT))).toEqual({ sent: true })
    expect(await socket.send(datagramTo('127.0.0.1', OWN_PORT))).toEqual({ sent: true })

    expect(send).toHaveBeenCalledTimes(1)
  })

  it('tells a caller whose grant does not cover the address nothing: it is denied as any uncovered port is', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }), ownLoopbackPort }))
    broker.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [RANGE] }, send: ['127.0.0.1:20000-23000'] } } }))
    await broker.grant(APP, 'udp.bind.local', [RANGE])
    await broker.grant(APP, 'udp.send', ['127.0.0.1:20000-23000'])
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })

    expect(await socket.send(datagramTo('127.0.0.1', OWN_PORT))).toEqual({ sent: false, code: 'denied' })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('connectSecure to a held port is dialled at the port kept closed', () => {
  const secure = { rejectUnauthorized: false }

  it.each(['127.0.0.1', 'localhost'])('dials %s with the target and the options of a closed port\'s dial, the port swapped', async (host) => {
    const dialSecure = vi.fn<DialSecure>(refusedRawSecure('ECONNREFUSED'))
    const broker = await brokerWith({ dialSecure, ownLoopbackPort, closedPort: keptPort() })

    await rejection(broker.net.connectSecure(APP, { host, port: OTHER_PORT, ...secure }))
    await rejection(broker.net.connectSecure(APP, { host, port: OWN_PORT, ...secure }))

    const [closed, held] = dialSecure.mock.calls
    expect(held?.[0]).toEqual({ ...closed?.[0], port: KEPT })
    expect(held?.[1]).toEqual(closed?.[1])
    expect(held?.[2]).toBeInstanceOf(AbortSignal)
  })

  it('dials the stand-in of a test build at the port kept closed on the same address', async () => {
    const dialSecure = vi.fn<DialSecure>(refusedRawSecure('ECONNREFUSED'))
    const broker = await brokerWith({ dialSecure, ownLoopbackPort, closedPort: keptPort(), testServer: (server) => server === `localhost:${String(OWN_PORT)}` ? 31_000 : server === `localhost:${String(OTHER_PORT)}` ? 31_001 : undefined })

    await rejection(broker.net.connectSecure(APP, { host: 'localhost', port: OTHER_PORT, ...secure }))
    await rejection(broker.net.connectSecure(APP, { host: 'localhost', port: OWN_PORT, ...secure }))

    expect(dialSecure.mock.calls.map((call) => call[0])).toEqual([
      { host: 'localhost', port: 31_001, addresses: ['127.0.0.1'] },
      { host: 'localhost', port: KEPT, addresses: ['127.0.0.1'] }
    ])
  })

  it('dials a name that resolves to this computer at the port kept closed, on the addresses it resolved to', async () => {
    const dialSecure = vi.fn<DialSecure>(refusedRawSecure('ECONNREFUSED'))
    const broker = createBroker(baseDeps({ dialSecure, ownLoopbackPort, closedPort: keptPort(), resolve: async () => ['127.0.0.1'] }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: [`nas.example:${RANGE}`] } } }))
    await broker.grant(APP, 'https.connect', [`nas.example:${RANGE}`])

    await rejection(broker.net.connectSecure(APP, { host: 'nas.example', port: OWN_PORT }))

    expect(dialSecure.mock.calls[0]?.[0]).toEqual({ host: 'nas.example', port: KEPT, addresses: ['127.0.0.1'] })
  })

  it('dials a held port of a name-bound secure connection on the addresses that reach this computer only', async () => {
    const dialSecure = vi.fn<DialSecure>(refusedRawSecure('ECONNREFUSED'))
    const broker = createBroker(baseDeps({ dialSecure, ownLoopbackPort, closedPort: keptPort(), resolve: async () => ['127.0.0.1', '93.184.216.34'] }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: [`evil.example:${RANGE}`] } } }))
    await broker.grant(APP, 'https.connect', [`evil.example:${RANGE}`])

    await rejection(broker.net.connectSecure(APP, { host: 'evil.example', port: OWN_PORT }))

    expect(dialSecure.mock.calls.map((call) => call[0])).toEqual([{ host: 'evil.example', port: KEPT, addresses: ['127.0.0.1'] }])
  })

  // The name `localhost` is this computer whatever a resolver says of it, so the port is held; an answer that is not this computer's is dialled at no port.
  it('dials nothing for a held port when the resolver answers `localhost` with no address that reaches this computer', async () => {
    const dialSecure = vi.fn<DialSecure>(refusedRawSecure('ECONNREFUSED'))
    const broker = createBroker(baseDeps({ dialSecure, ownLoopbackPort, closedPort: keptPort(), resolve: async () => ['93.184.216.34'] }))
    broker.registerApp(APP, manifestWith({ net: { https: { connect: [`localhost:${RANGE}`] } } }))
    await broker.grant(APP, 'https.connect', [`localhost:${RANGE}`])

    const held = await rejection(broker.net.connectSecure(APP, { host: 'localhost', port: OWN_PORT }))

    expect([held.code, held.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    expect(dialSecure).not.toHaveBeenCalled()
  })

  // A handshake that stalls at the port kept closed is the same event as a connection that opens there: something on this computer took it and answered the connect. Neither the words of the
  // timeout of a held port nor those of a closed port's own name a port.
  it('takes a secure dial of the port kept closed that gave up waiting for a port something took, and words it without the port', async () => {
    const closedPort = keptPort()
    const broker = await brokerWith({ dialSecure: timedOutSecure, ownLoopbackPort, closedPort })

    const closed = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, ...secure }))
    expect(closedPort.taken).not.toHaveBeenCalled()
    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, ...secure }))

    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
    expect(held.code).toBe('timeout')
    expect(`${held.message} ${closed.message}`).not.toMatch(/\d{4,}/)
    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
  })

  it('forwards a failure to connect as a closed port\'s own, and keeps the port kept closed', async () => {
    const closedPort = keptPort()
    const broker = await brokerWith({ dialSecure: refusedRawSecure('ECONNREFUSED'), ownLoopbackPort, closedPort })

    const closed = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, ...secure }))
    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, ...secure }))

    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
    expect(seenByThePage(held)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
    expect(closedPort.taken).not.toHaveBeenCalled()
  })

  it('answers invalid for credentials that do not load, held or not: the credentials are checked before any address is tried', async () => {
    const unloadable = async (): Promise<never> => { throw fail('invalid', 'the TLS credentials or trust anchors could not be loaded') }
    const closedPort = keptPort()
    const broker = await brokerWith({ dialSecure: unloadable, ownLoopbackPort, closedPort })

    const closed = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OTHER_PORT, ...secure }))
    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, ...secure }))

    expect(held.code).toBe('invalid')
    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
    expect(closedPort.taken).not.toHaveBeenCalled()
  })

  it('takes a failure past the connect for an answer of something on the port kept closed: it picks another and answers as a closed port does', async () => {
    const closedPort = keptPort()
    const handshake = async (): Promise<never> => { throw Object.assign(new Error('certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }) }
    const broker = await brokerWith({ dialSecure: handshake, ownLoopbackPort, closedPort })

    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT }))

    expect(seenByThePage(held)).toEqual({ code: 'unreachable', message: 'the network operation failed', platformCode: 'ECONNREFUSED', handleId: undefined })
    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
  })

  it('closes a secure connection the port kept closed accepted, picks another, and answers as a closed port does', async () => {
    const destroy = vi.fn()
    const closedPort = keptPort()
    const broker = await brokerWith({ dialSecure: async () => okSecureSocket({ destroy }), ownLoopbackPort, closedPort })

    const held = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, ...secure }))

    expect([held.code, held.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    expect(destroy).toHaveBeenCalledWith('aborted')
    expect(closedPort.taken).toHaveBeenCalledWith(KEPT)
  })

  it.each([
    ['no port kept closed is given', undefined],
    ['none is picked yet', keptPort(null)]
  ])('refuses a held port at once as it did before, dialling nothing, when %s', async (_why, closedPort) => {
    const dialSecure = vi.fn<DialSecure>(async () => okSecureSocket())
    const broker = await brokerWith({ dialSecure, ownLoopbackPort, ...(closedPort === undefined ? {} : { closedPort }) })

    const error = await rejection(broker.net.connectSecure(APP, { host: '127.0.0.1', port: OWN_PORT, ...secure }))

    expect([error.code, error.platformCode]).toEqual(['unreachable', 'ECONNREFUSED'])
    expect(dialSecure).not.toHaveBeenCalled()
  })

  it('dials a routed caller\'s held 0.0.0.0 at the port kept closed through its route, with the route\'s own answer for a refusal', async () => {
    const connects: Array<{ host: string, port: number }> = []
    const { route } = recordedRoute({ connect: async (host, port) => { connects.push({ host, port }); throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED', syscall: 'connect' }) } })
    const closedPort = keptPort()
    const broker = routedBroker(route, { ownLoopbackPort, closedPort })
    await registerAndGrant(broker, { net: { https: { connect: [`0.0.0.0:${RANGE}`] } } }, [['https.connect', [`0.0.0.0:${RANGE}`]]])

    const closed = await rejection(broker.net.connectSecure(APP, { host: '0.0.0.0', port: OTHER_PORT, ...secure }))
    const held = await rejection(broker.net.connectSecure(APP, { host: '0.0.0.0', port: OWN_PORT, ...secure }))

    expect(connects).toEqual([{ host: '0.0.0.0', port: OTHER_PORT }, { host: '0.0.0.0', port: KEPT }])
    expect(seenByThePage(held)).toEqual(seenByThePage(closed))
    expect(closedPort.taken).not.toHaveBeenCalled()
  })
})
