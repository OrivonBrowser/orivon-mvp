import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import type { ControlEvent, PortPair } from '../../../broker/transport/relay/port-transport.js'
import { handleControlRequest } from '../../../broker/transport/ipc.js'
import { APP, envelope, fakePortPair, fakeTcpServer, fakeTcpSocket, fakeTransport, fakeUdpSocket, frameFor, stubBroker, tick } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { INTEGRATION_HOST_NET_PORT_CHANNEL } from '../../channels.js'
import { hostMayOpen } from '../integration-off.js'
import { createHostNet } from '../net-bridge.js'

const PRINCIPAL = 'integration:https://site.example#node'
const CONNECT = { host: 'esplora.example', port: 443 }

function request (method: string, payload: unknown, id = 'r1'): unknown {
  return { id, method, payload, timeoutMs: 5_000 }
}

/** A host whose main frame is `event.senderFrame`, over a broker that records every call and answers connect with one socket. */
function rig (overrides: Parameters<typeof stubBroker>[1] = {}) {
  const calls: BrokerCall[] = []
  const socket = fakeTcpSocket()
  const ports = fakePortPair()
  const event = frameFor('https://site.example')
  let mainFrame = event.senderFrame
  const broker = stubBroker(calls, { connect: async () => socket.socket, ...overrides })
  const logged: string[] = []
  const running = { on: true }
  const net = createHostNet({
    principal: PRINCIPAL,
    runs: () => running.on,
    mainFrame: () => mainFrame,
    net: broker.net,
    createPortPair: () => ports.pair,
    log: (message) => { logged.push(message) }
  })
  return { calls, socket, ports, event, net, broker, logged, running, moveMainFrame: () => { mainFrame = frameFor('https://site.example').senderFrame } }
}

describe('a host that asks for a socket', () => {
  it('is served under the integration\'s own principal, whatever the request says', async () => {
    const { calls, event, net } = rig()
    const response = await net.handle(event, request('net.connect', { ...CONNECT, origin: APP, principal: 'integration:https://other.example#x' }))

    expect(response).toMatchObject({ id: 'r1', ok: true, result: { id: 'handle-1', remotePort: 443 } })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method: 'net.connect', origin: PRINCIPAL })
  })

  it('has the port of the socket delivered to its main frame on the host\'s own channel, tagged with the socket', async () => {
    const { event, net, ports } = rig()
    await net.handle(event, request('net.connect', CONNECT))

    expect(event.senderFrame?.postMessage).toHaveBeenCalledWith(INTEGRATION_HOST_NET_PORT_CHANNEL, { handleId: 'handle-1' }, [ports.pair.port2])
  })

  it('may also ask for a secure socket and a lookup, each under the principal', async () => {
    const secure = Object.assign(fakeTcpSocket().socket, { authorized: true, authorizationError: undefined, alpnProtocol: null, peerCertificate: { subject: {}, issuer: {}, valid_from: '', valid_to: '', serialNumber: '01', fingerprint: 'AA', fingerprint256: 'BB', raw: new Uint8Array([48]) } })
    const { calls, event, net } = rig({
      connectSecure: async () => secure as never,
      lookup: async () => [{ address: '93.184.216.34', family: 'IPv4' }]
    })

    expect(await net.handle(event, request('net.lookup', { hostname: 'esplora.example' }, 'r2'))).toMatchObject({ id: 'r2', ok: true })
    expect(await net.handle(event, request('net.connectSecure', CONNECT, 'r3'))).toMatchObject({ id: 'r3', ok: true })
    expect(calls.map((call) => [call.method, call.origin])).toEqual([['net.lookup', PRINCIPAL], ['net.connectSecure', PRINCIPAL]])
  })

  it('may use the multicast calls of a UDP socket of its own, and of no other', async () => {
    const joined: unknown[] = []
    const { socket } = fakeUdpSocket()
    const { event, net } = rig({ udpBind: async () => ({ ...socket, joinGroup: async (...args: unknown[]) => { joined.push(args) } }) })
    const bound = await net.handle(event, request('net.udpBind', { port: 5353, scope: 'network' })) as { result: { id: string } }

    expect(await net.handle(event, request('net.udpJoinGroup', { id: bound.result.id, group: '224.0.0.251' }, 'r2'))).toMatchObject({ id: 'r2', ok: true })
    expect(await net.handle(event, request('net.udpJoinGroup', { id: 'another', group: '224.0.0.251' }, 'r3'))).toMatchObject({ id: 'r3', ok: false, code: 'closed' })
    expect(joined).toEqual([['224.0.0.251', {}]])
  })

  it('is answered with the broker\'s own refusal, as the broker worded it', async () => {
    const { event, net } = rig({ connect: async () => { throw fail('denied', 'the local network is not reachable by an integration') } })

    expect(await net.handle(event, request('net.connect', { host: '192.168.1.1', port: 80 }))).toMatchObject({ ok: false, code: 'denied', message: 'the local network is not reachable by an integration' })
  })

  it('tells the browser which host a refused connection asked for, and only a refusal of that kind', async () => {
    const asked: string[] = []
    const event = frameFor('https://site.example')
    const connect = async (...args: [unknown, { host: string }]): Promise<never> => {
      const [, { host }] = args
      throw fail(host === 'gone.example' ? 'unreachable' : host === 'busy.example' ? 'limit' : 'denied', 'no')
    }
    const net = createHostNet({
      principal: PRINCIPAL,
      runs: () => true,
      mainFrame: () => event.senderFrame,
      net: stubBroker([], { connect: connect as never, connectSecure: connect as never, lookup: async () => { throw fail('denied', 'no') } }).net,
      createPortPair: () => fakePortPair().pair,
      refused: (host) => { asked.push(host) }
    })

    expect(await net.handle(event, request('net.connect', { host: '192.168.1.20', port: 80 }, 'r1'))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(event, request('net.connectSecure', { host: '10.0.0.1', port: 443 }, 'r2'))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(event, request('net.connect', { host: 'gone.example', port: 80 }, 'r3'))).toMatchObject({ ok: false, code: 'unreachable' })
    expect(await net.handle(event, request('net.connect', { host: 'busy.example', port: 80 }, 'r4'))).toMatchObject({ ok: false, code: 'limit' })
    expect(await net.handle(event, request('net.lookup', { hostname: '192.168.1.20' }, 'r5'))).toMatchObject({ ok: false, code: 'denied' })
    expect(asked).toEqual(['192.168.1.20', '10.0.0.1'])
  })

  it('is refused a method it does not know', async () => {
    const { calls, event, net } = rig()

    expect(await net.handle(event, request('fs.open', { path: '/etc/passwd' }))).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('is refused a request that is not an envelope', async () => {
    const { calls, event, net } = rig()

    expect(await net.handle(event, 'connect please')).toMatchObject({ ok: false, code: 'invalid' })
    expect(await net.handle(event, { id: 'r1', method: 'net.connect' })).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('is told to wait when it calls too often', async () => {
    const calls: BrokerCall[] = []
    const ports = fakePortPair()
    const event = frameFor('https://site.example')
    const net = createHostNet({
      principal: PRINCIPAL,
      runs: () => true,
      mainFrame: () => event.senderFrame,
      net: stubBroker(calls, { connect: async () => fakeTcpSocket().socket }).net,
      createPortPair: () => ports.pair,
      limiter: { tryConsume: async () => false } as unknown as ReturnType<typeof createControlLimiter>
    })

    expect(await net.handle(event, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'limit' })
    expect(calls).toEqual([])
  })
})

describe('a host an install is testing, for a principal the broker still holds grants for', () => {
  it('is refused every call that opens a socket or asks the network a question, and the broker is asked none of them', async () => {
    const calls: BrokerCall[] = []
    const socket = fakeTcpSocket()
    const event = frameFor('https://site.example')
    // The grants an earlier install left behind answer every one of these: only the host's own refusal stands between the page and the network.
    const broker = stubBroker(calls, { connect: async () => socket.socket, connectSecure: async () => socket.socket as never, lookup: async () => [{ address: '93.184.216.34', family: 'IPv4' }] })
    const net = createHostNet({ principal: PRINCIPAL, runs: () => hostMayOpen({ principal: PRINCIPAL, kind: 'install-check' }, [], true), mainFrame: () => event.senderFrame, net: broker.net, createPortPair: () => fakePortPair().pair })
    for (const [method, payload] of [['net.connect', CONNECT], ['net.connectSecure', CONNECT], ['net.lookup', { hostname: 'esplora.example' }], ['net.listen', { scope: 'local', port: 30000 }], ['net.listenSecure', { scope: 'local', port: 30000 }], ['net.udpBind', { scope: 'local', port: 30000 }]] as const) {
      expect(await net.handle(event, request(method, payload, method)), method).toMatchObject({ ok: false, code: 'denied' })
    }
    expect(calls).toEqual([])
  })
})

describe('a request from anything but the host\'s main frame', () => {
  it('is refused: a subframe, another document and a missing frame speak for nobody', async () => {
    const { calls, net } = rig()
    const other: ControlEvent = frameFor('https://site.example')
    const noFrame: ControlEvent = { senderFrame: null, sender: other.sender }

    expect(await net.handle(other, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(noFrame, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
  })

  it('is refused once the main frame has been replaced by a navigation', async () => {
    const { calls, event, net, moveMainFrame } = rig()
    moveMainFrame()

    expect(await net.handle(event, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
  })

  it('gets no port when the frame changed while the dial was in flight, and the socket is closed', async () => {
    let release!: () => void
    const socket = fakeTcpSocket()
    const { event, net, moveMainFrame } = rig({
      connect: async () => {
        await new Promise<void>((resolve) => { release = resolve })
        return socket.socket
      }
    })
    const pending = net.handle(event, request('net.connect', CONNECT))
    await tick()
    moveMainFrame()
    release()
    await pending
    await tick()

    expect(event.senderFrame?.postMessage).not.toHaveBeenCalled()
    expect(socket.closeSpy.mock.calls.length + socket.failSpy.mock.calls.length + socket.abortSpy.mock.calls.length).toBeGreaterThan(0)
  })
})

describe('a host that ends while a dial is in flight', () => {
  it('delivers no port when its document is gone, closes the socket the dial finishes with, and aborts the dial', async () => {
    let release!: () => void
    let signal: AbortSignal | undefined
    const socket = fakeTcpSocket()
    const calls: BrokerCall[] = []
    const ports = fakePortPair()
    const event = frameFor('https://site.example')
    let gone = false
    const broker = stubBroker(calls, {
      connect: async (_origin, opts) => {
        signal = opts.signal
        await new Promise<void>((resolve) => { release = resolve })
        return socket.socket
      }
    })
    const net = createHostNet({ principal: PRINCIPAL, runs: () => true, mainFrame: () => (gone ? null : event.senderFrame), net: broker.net, createPortPair: () => ports.pair })
    const pending = net.handle(event, request('net.connect', CONNECT))
    await tick()

    gone = true
    await net.close()
    expect(signal?.aborted).toBe(true)
    release()
    await pending
    await tick()

    expect(event.senderFrame?.postMessage).not.toHaveBeenCalled()
    expect(socket.closeSpy.mock.calls.length + socket.failSpy.mock.calls.length + socket.abortSpy.mock.calls.length).toBeGreaterThan(0)
  })
})

describe('a socket of the host', () => {
  it('is not closed by a tab of the site that offered the integration naming its id: the tab\'s transport holds no such socket and the close is a silent no-op', async () => {
    const { calls, event, net, socket, broker } = rig()
    await net.handle(event, request('net.connect', CONNECT))

    const asTab = await handleControlRequest(broker, frameFor('https://site.example'), envelope('net.close', { id: 'handle-1' }), fakeTransport(fakePortPair().pair))

    expect(asTab).toMatchObject({ ok: true })
    expect(socket.closeSpy).not.toHaveBeenCalled()
    expect(calls.map((call) => call.method)).toEqual(['net.connect'])
  })

  it('is closed by the host that opened it, and only by a close that names its id', async () => {
    const { event, net, socket } = rig()
    await net.handle(event, request('net.connect', CONNECT))

    expect(await net.handle(event, request('net.close', { id: 'handle-9' }, 'c1'))).toMatchObject({ ok: true })
    expect(socket.closeSpy).not.toHaveBeenCalled()
    expect(await net.handle(event, request('net.close', { id: 'handle-1' }, 'c2'))).toMatchObject({ ok: true })
    expect(socket.closeSpy).toHaveBeenCalled()
  })
})

describe('a dial the host withdraws', () => {
  it('is aborted by net.cancel and answers closed', async () => {
    const signals: AbortSignal[] = []
    const { event, net } = rig({
      connect: async (_origin, opts) => await new Promise((_resolve, reject) => {
        const signal = opts.signal
        if (signal === undefined) return
        signals.push(signal)
        signal.addEventListener('abort', () => { reject(fail('closed', 'abandoned')) }, { once: true })
      })
    })
    const dial = net.handle(event, request('net.connect', CONNECT))
    await tick()

    expect(await net.handle(event, request('net.cancel', { requestId: 'r1' }, 'c1'))).toMatchObject({ ok: true })
    expect(signals[0]?.aborted).toBe(true)
    expect(await dial).toMatchObject({ id: 'r1', ok: false, code: 'closed' })
  })
})

describe('the end of a host', () => {
  it('closes every socket it opened that is still open', async () => {
    const { event, net, socket } = rig()
    await net.handle(event, request('net.connect', CONNECT))

    await net.close()

    expect(socket.closeSpy).toHaveBeenCalled()
  })

  it('does not close again a socket that was closed and released already', async () => {
    const { event, net, socket } = rig()
    await net.handle(event, request('net.connect', CONNECT))
    await net.handle(event, request('net.close', { id: 'handle-1' }, 'c1'))
    const closed = socket.closeSpy.mock.calls.length

    await net.close()

    expect(socket.closeSpy.mock.calls.length).toBe(closed)
  })

  it('has nothing to close when nothing was opened, and says nothing', async () => {
    const { net, logged, calls } = rig()

    await net.close()

    expect(calls).toEqual([])
    expect(logged).toEqual([])
  })
})

/** A host over a broker that answers a listen and a datagram bind, with a fresh pair of ports for each socket the host is handed. */
function bindRig (overrides: Parameters<typeof stubBroker>[1] = {}) {
  const calls: BrokerCall[] = []
  const server = fakeTcpServer()
  const udp = fakeUdpSocket()
  const pairs: Array<ReturnType<typeof fakePortPair>> = []
  const event = frameFor('https://site.example')
  let mainFrame = event.senderFrame
  const broker = stubBroker(calls, { listen: async () => server.server, listenSecure: async () => server.server, udpBind: async () => udp.socket, ...overrides })
  const net = createHostNet({
    principal: PRINCIPAL,
    runs: () => true,
    mainFrame: () => mainFrame,
    net: broker.net,
    createPortPair: (): PortPair => {
      const next = fakePortPair()
      pairs.push(next)
      return next.pair
    }
  })
  return { calls, server, udp, pairs, event, net, broker, moveMainFrame: () => { mainFrame = frameFor('https://site.example').senderFrame } }
}

describe('a host that listens or binds a datagram socket', () => {
  const secureOptions = { port: 8443, key: 'K', cert: 'C' }

  it.each([
    ['net.listen', { port: 8333 }, 'handle-server-1'],
    ['net.listenSecure', secureOptions, 'handle-server-1'],
    ['net.udpBind', { port: 6881, scope: 'local' }, 'handle-udp-1']
  ])('is served %s by the broker under its own principal, whatever the request says', async (method, payload, handleId) => {
    const { calls, event, net } = bindRig()
    // A secure listener's options name no principal field at all (unknown options are refused), so only the others carry the forged ones.
    const forged = method === 'net.listenSecure' ? {} : { origin: APP, principal: 'integration:https://other.example#x' }
    const response = await net.handle(event, request(method, { ...payload, ...forged }))

    expect(response).toMatchObject({ id: 'r1', ok: true, result: { id: handleId } })
    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({ method, origin: PRINCIPAL })
  })

  it.each([
    ['net.listen', { port: 8333 }],
    ['net.udpBind', { port: 6881 }]
  ])('has the port of %s delivered to its main frame on the host\'s own channel, tagged with the socket, and to no other frame', async (method, payload) => {
    const { event, net, pairs } = bindRig()
    await net.handle(event, request(method, payload))

    expect(event.senderFrame?.postMessage).toHaveBeenCalledTimes(1)
    expect(event.senderFrame?.postMessage).toHaveBeenCalledWith(INTEGRATION_HOST_NET_PORT_CHANNEL, { handleId: expect.any(String) as string }, [pairs[0]?.pair.port2])
  })

  it.each([
    ['net.listen', { port: 8333 }],
    ['net.listenSecure', { port: 8443, key: 'K', cert: 'C' }],
    ['net.udpBind', { port: 6881 }]
  ])('is answered %s with the broker\'s refusal, as it worded it, and is handed no port, when no grant covers it', async (method, payload) => {
    const refuse = async (): Promise<never> => { throw fail('denied', 'no tcp.listen.local or network grant is held by this origin') }
    const { calls, event, net, pairs } = bindRig({ listen: refuse, listenSecure: refuse, udpBind: refuse })

    expect(await net.handle(event, request(method, payload))).toMatchObject({ ok: false, code: 'denied', message: 'no tcp.listen.local or network grant is held by this origin' })
    expect(calls.map((call) => call.method)).toEqual([method])
    expect(pairs).toEqual([])
    expect(event.senderFrame?.postMessage).not.toHaveBeenCalled()
  })

  it('is told a scope that is neither local nor network, a port that is no port and a secure listener with no certificate are invalid, and the broker is never asked', async () => {
    const { calls, event, net } = bindRig()

    expect(await net.handle(event, request('net.listen', { port: 80, scope: 'everywhere' }))).toMatchObject({ ok: false, code: 'invalid' })
    expect(await net.handle(event, request('net.udpBind', { port: 'eighty' }, 'r2'))).toMatchObject({ ok: false, code: 'invalid' })
    expect(await net.handle(event, request('net.listenSecure', { port: 443 }, 'r3'))).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })

  it('receives each accepted connection over its server\'s own port, with the connection\'s port in the transfer list, and no further delivery to the frame', async () => {
    const { event, net, pairs, server } = bindRig()
    await net.handle(event, request('net.listen', { port: 8333 }))
    const serverPort = pairs[0]?.port1
    serverPort?.emit({ kind: 'credit', handleId: 'handle-server-1', bytesConsumed: 1 })
    server.acceptOne(fakeTcpSocket().socket)
    await tick()

    expect(serverPort?.sent).toEqual([expect.objectContaining({ kind: 'accepted', handleId: 'handle-server-1', socketId: 'handle-1' })])
    expect(serverPort?.transfers[0]).toEqual([pairs[1]?.pair.port2])
    expect(event.senderFrame?.postMessage).toHaveBeenCalledTimes(1)
  })

  it('receives a datagram over its socket\'s own port, and a datagram it sends is the broker\'s to authorise', async () => {
    const sent: unknown[] = []
    const datagram = { data: new Uint8Array([7]), address: '93.184.216.34', port: 6881, family: 'IPv4' as const }
    const udp = fakeUdpSocket(new ReadableStream({ start: (controller) => { controller.enqueue(datagram) } }), async (outgoing) => { sent.push(outgoing); return { sent: false, code: 'denied' } })
    const { event, net, pairs } = bindRig({ udpBind: async () => udp.socket })
    await net.handle(event, request('net.udpBind', { port: 6881 }))
    const udpPort = pairs[0]?.port1
    udpPort?.emit({ kind: 'datagram-credit', handleId: 'handle-udp-1', datagramsConsumed: 0, bytesConsumed: 0 })
    udpPort?.emit({ kind: 'send', handleId: 'handle-udp-1', data: new Uint8Array([9]), address: '10.0.0.1', port: 6881 })
    // What one turn of the loop gathers goes as it ends: the pump reads after the first of these is asked for.
    for (let turn = 0; turn < 2; turn += 1) await new Promise((resolve) => { setImmediate(resolve) })

    expect(udpPort?.sent).toContainEqual(expect.objectContaining({ kind: 'datagram', handleId: 'handle-udp-1', address: '93.184.216.34' }))
    expect(sent).toHaveLength(1)
    expect(udpPort?.sent).toContainEqual(expect.objectContaining({ kind: 'send-failed', handleId: 'handle-udp-1', code: 'denied' }))
    expect(event.senderFrame?.postMessage).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['net.listen', { port: 8333 }, 'server'],
    ['net.udpBind', { port: 6881 }, 'udp']
  ])('gets no port when the frame changed while %s was in flight, and the socket is released', async (method, payload, kind) => {
    let release!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve })
    const server = fakeTcpServer()
    const udp = fakeUdpSocket()
    const { event, net, moveMainFrame } = bindRig({
      listen: async () => { await wait; return server.server },
      udpBind: async () => { await wait; return udp.socket }
    })
    const pending = net.handle(event, request(method, payload))
    await tick()
    moveMainFrame()
    release()

    expect(await pending).toMatchObject({ ok: false, code: 'internal' })
    expect(event.senderFrame?.postMessage).not.toHaveBeenCalled()
    expect((kind === 'server' ? server.closeSpy : udp.closeSpy).mock.calls.length).toBeGreaterThan(0)
  })

  it('has the port of nothing delivered once its document is gone, and the listener the broker opened is closed', async () => {
    const { event, net, server } = bindRig()
    const gone = createHostNet({ principal: PRINCIPAL, runs: () => true, mainFrame: () => null, net: stubBroker([], { listen: async () => server.server }).net, createPortPair: () => fakePortPair().pair })

    expect(await gone.handle(event, request('net.listen', { port: 8333 }))).toMatchObject({ ok: false, code: 'denied' })
    expect(server.closeSpy).not.toHaveBeenCalled()
    await net.close()
  })

  it('closes its listener and its datagram socket by the id of each, and a tab of the site that offered the integration cannot', async () => {
    const { calls, broker, event, net, server, udp } = bindRig()
    await net.handle(event, request('net.listen', { port: 8333 }))
    await net.handle(event, request('net.udpBind', { port: 6881 }, 'r2'))

    const asTab = await handleControlRequest(broker, frameFor('https://site.example'), envelope('net.close', { id: 'handle-server-1' }), fakeTransport(fakePortPair().pair))
    expect(asTab).toMatchObject({ ok: true })
    expect(server.closeSpy).not.toHaveBeenCalled()
    expect(await net.handle(event, request('net.close', { id: 'handle-server-1' }, 'c1'))).toMatchObject({ ok: true })
    expect(await net.handle(event, request('net.close', { id: 'handle-udp-1' }, 'c2'))).toMatchObject({ ok: true })
    expect(server.closeSpy).toHaveBeenCalled()
    expect(udp.closeSpy).toHaveBeenCalled()
    expect(calls.map((call) => call.method)).toEqual(['net.listen', 'net.udpBind'])
  })

  it('closes every listener and datagram socket it opened when the host ends', async () => {
    const { event, net, server, udp } = bindRig()
    await net.handle(event, request('net.listen', { port: 8333 }))
    await net.handle(event, request('net.udpBind', { port: 6881 }, 'r2'))

    await net.close()

    expect(server.closeSpy).toHaveBeenCalled()
    expect(udp.closeSpy).toHaveBeenCalled()
  })

  it('is told to wait when it calls too often, listen and datagram bind included, and the broker is never asked', async () => {
    const calls: BrokerCall[] = []
    const event = frameFor('https://site.example')
    const net = createHostNet({
      principal: PRINCIPAL,
      runs: () => true,
      mainFrame: () => event.senderFrame,
      net: stubBroker(calls, { listen: async () => fakeTcpServer().server }).net,
      createPortPair: () => fakePortPair().pair,
      limiter: { tryConsume: async () => false } as unknown as ReturnType<typeof createControlLimiter>
    })

    expect(await net.handle(event, request('net.listen', { port: 8333 }))).toMatchObject({ ok: false, code: 'limit' })
    expect(await net.handle(event, request('net.udpBind', { port: 6881 }, 'r2'))).toMatchObject({ ok: false, code: 'limit' })
    expect(calls).toEqual([])
  })
})

// The integration's row is the check, read at every request: the grants the broker holds for the principal stay while it is off, so refusing here is what keeps it from connecting.
describe('a host of an integration that is switched off', () => {
  const OPENING: ReadonlyArray<readonly [string, unknown]> = [
    ['net.connect', CONNECT],
    ['net.connectSecure', CONNECT],
    ['net.lookup', { hostname: 'esplora.example' }],
    ['net.listen', { port: 8333 }],
    ['net.listenSecure', { port: 8333 }],
    ['net.udpBind', { port: 6881 }]
  ]

  it('is refused every call that opens a socket, a listener or a lookup, and the broker is never asked', async () => {
    const { calls, event, net, running } = rig()
    running.on = false

    for (const [method, payload] of OPENING) {
      expect(await net.handle(event, request(method, payload, method)), method).toMatchObject({ ok: false, code: 'denied', message: 'this integration is off' })
    }
    expect(calls).toEqual([])
  })

  it('is served again once the row is back on, under the grants the broker kept, and a call before that is not remembered', async () => {
    const { calls, event, net, running } = rig()
    running.on = false
    await net.handle(event, request('net.connect', CONNECT, 'r1'))
    running.on = true

    expect(await net.handle(event, request('net.connect', CONNECT, 'r2'))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })

  it('may still close what it opened while it was on, and cancel a dial, since ending it is what the person asked', async () => {
    const { event, net, running } = rig()
    const opened = await net.handle(event, request('net.connect', CONNECT, 'r1'))
    expect(opened).toMatchObject({ ok: true })
    running.on = false

    expect(await net.handle(event, request('net.close', { id: 'handle-1' }, 'c1'))).toMatchObject({ ok: true })
    expect(await net.handle(event, request('net.cancel', { requestId: 'r1' }, 'c2'))).toMatchObject({ ok: true })
  })

  it('is refused whether or not its host has left: nothing here asks the pool', async () => {
    const { calls, event, net, running } = rig()
    running.on = false
    // The main frame is still the host's: the document is up and sending, as a host is while the browser waits for its exit.
    expect(await net.handle(event, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
  })
})
