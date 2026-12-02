import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { createControlLimiter } from '../../../broker/transport/control-limiter.js'
import type { ControlEvent } from '../../../broker/transport/relay/port-transport.js'
import { handleControlRequest } from '../../../broker/transport/ipc.js'
import { APP, envelope, fakePortPair, fakeTcpSocket, fakeTransport, frameFor, stubBroker, tick } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { INTEGRATION_HOST_NET_PORT_CHANNEL } from '../../channels.js'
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
  const net = createHostNet({
    principal: PRINCIPAL,
    mainFrame: () => mainFrame,
    net: broker.net,
    createPortPair: () => ports.pair,
    log: (message) => { logged.push(message) }
  })
  return { calls, socket, ports, event, net, broker, logged, moveMainFrame: () => { mainFrame = frameFor('https://site.example').senderFrame } }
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

  it('is refused a datagram socket and a listening server, and the broker is never asked', async () => {
    const { calls, event, net } = rig()

    expect(await net.handle(event, request('net.udpBind', { port: 6881 }))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(event, request('net.listen', { port: 8333 }, 'r2'))).toMatchObject({ ok: false, code: 'denied' })
    expect(await net.handle(event, request('net.listenSecure', { port: 8443 }, 'r3'))).toMatchObject({ ok: false, code: 'denied' })
    expect(calls).toEqual([])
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
      mainFrame: () => event.senderFrame,
      net: stubBroker(calls, { connect: async () => fakeTcpSocket().socket }).net,
      createPortPair: () => ports.pair,
      limiter: { tryConsume: async () => false } as unknown as ReturnType<typeof createControlLimiter>
    })

    expect(await net.handle(event, request('net.connect', CONNECT))).toMatchObject({ ok: false, code: 'limit' })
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
    const net = createHostNet({ principal: PRINCIPAL, mainFrame: () => (gone ? null : event.senderFrame), net: broker.net, createPortPair: () => ports.pair })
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
