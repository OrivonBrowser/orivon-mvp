// What a socket remembers of its `udp.send` decisions, what drops it, and the order datagrams leave in.

import { describe, expect, it, vi } from 'vitest'
import { APP, baseDeps, manifestWith, okUdpSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { createDatagramSink } from '../transport/relay/datagram-sink.js'
import type { Broker, CreateBrokerOptions, ProxyProbe } from '../broker-contracts.js'
import type { FailableUdpSocket } from '../handles/handle-contracts.js'
import type { Datagram, IpFamily, Pattern } from '../../contracts/index.js'

const PEER = '93.184.216.34'
const to = (address: string, byte = 0): Datagram => ({ data: new Uint8Array([byte]), address, port: 6881, family: 'IPv4' })

/** A probe that knows what it was told, as the caching one does. */
function knowing (answers: Map<string, boolean> = new Map()): ProxyProbe {
  return Object.assign(async (url: string) => {
    if (!answers.has(url)) answers.set(url, false)
    return answers.get(url) as boolean
  }, { known: (url: string) => answers.get(url) })
}

async function sender (over: Partial<CreateBrokerOptions> = {}, patterns: readonly Pattern[] = ['*:*'], family: IpFamily = 'ipv4'): Promise<{ broker: Broker, socket: FailableUdpSocket, left: number[], reached: string[], grantId: string }> {
  const left: number[] = []
  const reached: string[] = []
  const broker = createBroker(baseDeps({
    proxyConfigured: knowing(),
    bind: async () => okUdpSocket({ send: async (datagram) => { left.push(datagram.data[0] as number); reached.push(datagram.address); return { sent: true } } }),
    ...over
  }))
  broker.registerApp(APP, manifestWith({ net: { udp: { bind: { network: ['6881-6889'] }, send: ['*:*'] } } }))
  await broker.grant(APP, 'udp.bind.network', ['6881-6889'])
  const { id } = await broker.grant(APP, 'udp.send', patterns)
  return { broker, socket: await broker.net.udpBind(APP, { port: 6881, family }) as FailableUdpSocket, left, reached, grantId: id }
}

const DENIED = { sent: false, code: 'denied' }
/** What a name that does not exist is answered with, and one whose addresses no grant reaches. */
const MISSING = { sent: false, code: 'unreachable', platformCode: 'net::ERR_NAME_NOT_RESOLVED' }
const numbers = (count: number, from = 0): number[] => Array.from({ length: count }, (_, i) => from + i)

describe('udp.send -- a decision that is remembered', () => {
  it('asks the proxy probe nothing more for a peer whose answer it knows', async () => {
    const ask = vi.fn(async () => false)
    const { socket, left } = await sender({ proxyConfigured: Object.assign(ask, { known: () => false }) })
    await socket.send(to(PEER))
    const asked = ask.mock.calls.length
    for (const n of numbers(10, 1)) await socket.send(to(PEER, n))
    expect(ask).toHaveBeenCalledTimes(asked)
    expect(left).toEqual(numbers(11))
  })

  it('refuses the next datagram once a proxy applies', async () => {
    let proxied = false
    const { socket, left } = await sender({ proxyConfigured: Object.assign(async () => proxied, { known: () => proxied }) })
    expect(await socket.send(to(PEER))).toEqual({ sent: true })
    proxied = true
    expect(await socket.send(to(PEER))).toEqual(DENIED)
    expect(left).toHaveLength(1)
  })

  it('asks again when the probe no longer knows', async () => {
    let known: boolean | undefined = false
    const ask = vi.fn(async () => false)
    const { socket } = await sender({ proxyConfigured: Object.assign(ask, { known: () => known }) })
    await socket.send(to(PEER))
    const asked = ask.mock.calls.length
    known = undefined
    await socket.send(to(PEER))
    expect(ask).toHaveBeenCalledTimes(asked + 1)
  })

  it.each([['the website', undefined], ['the page\'s own way', 'socks5']] as const)('stops the very next datagram of one batch when %s gets another route in the middle of it, though the peer is remembered', async (_what, way) => {
    let routed = false
    const left: number[] = []
    const { broker } = await sender({
      routeFor: (_key, asked) => routed && asked === way ? { provider: {} } as never : undefined,
      bind: async () => okUdpSocket({ send: async (datagram) => { left.push(datagram.data[0] as number); if (left.length === 33) routed = true; return { sent: true } } })
    })
    const socket = await broker.net.udpBind(APP, { port: 6881 }, way) as FailableUdpSocket
    expect(await socket.send(to(PEER))).toEqual({ sent: true })
    const told = vi.fn()
    const sink = createDatagramSink({ handleId: 'udp', send: told, sendDatagram: async (datagram) => await socket.send(datagram), windowDatagrams: 64 })
    sink.handleSendMany(numbers(64, 1).map((n) => to(PEER, n)))
    await vi.waitFor(() => { expect(told.mock.calls.filter(([message]) => (message as { kind: string }).kind === 'send-failed')).toHaveLength(32) })
    expect(left, 'one before the batch, and what left before the route was there').toEqual(numbers(33))
  })

  it('stops the very next datagram when the grant is revoked, in the middle of a burst', async () => {
    const { broker, socket, left, grantId } = await sender()
    await socket.send(to(PEER))
    const before = numbers(5, 1).map(async (n) => await socket.send(to(PEER, n)))
    const revoked = broker.revoke(APP, grantId)
    const after = numbers(5, 6).map(async (n) => await socket.send(to(PEER, n)))
    expect(await Promise.all(before)).toEqual(before.map(() => ({ sent: true })))
    await revoked
    expect(await Promise.all(after)).toEqual(after.map(() => DENIED))
    expect(left).toEqual(numbers(6))
  })

  it('forgets every peer when another grant takes the place of the one they were allowed under', async () => {
    const { broker, socket } = await sender()
    await socket.send(to(PEER))
    await socket.send(to('1.2.3.4'))
    await broker.grant(APP, 'udp.send', ['1.2.3.4:6881'])
    expect(await socket.send(to(PEER))).toEqual(DENIED)
    expect(await socket.send(to('1.2.3.4'))).toEqual({ sent: true })
    expect(await socket.send(to(PEER))).toEqual(DENIED)
  })

  it('refuses a peer it remembers once a route is in force', async () => {
    let routed = false
    const { socket, left } = await sender({ routeFor: () => routed ? { provider: {} } as never : undefined })
    await socket.send(to(PEER))
    routed = true
    expect(await socket.send(to(PEER))).toEqual(DENIED)
    expect(left).toHaveLength(1)
  })

  it('refuses a peer it remembers once this computer has joined that peer\'s network, and never one the grant writes out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      let joined = false
      const card = { address: PEER, family: 'IPv4', internal: false, mac: 'aa:bb:cc:dd:ee:ff', netmask: '255.255.255.0' }
      const interfaces = (): Record<string, Array<typeof card>> => joined ? { eth0: [card] } : {}
      const { socket, left } = await sender({ interfaces })
      const written = await sender({ interfaces }, [`${PEER}:6881`])
      for (const one of [socket, written.socket]) expect(await one.send(to(PEER))).toEqual({ sent: true })
      joined = true
      vi.setSystemTime(Date.now() + 5_000)
      expect(await socket.send(to(PEER))).toEqual(DENIED)
      expect(await written.socket.send(to(PEER))).toEqual({ sent: true })
      expect(left).toHaveLength(1)
    } finally { vi.useRealTimers() }
  })

  it('never remembers a name: what it answers is asked and judged for each datagram (T12)', async () => {
    const answers = [PEER, '1.2.3.4', '127.0.0.1']
    const { socket, reached } = await sender({ resolve: async () => [answers.shift() as string] })
    expect(await socket.send(to('peer.example'))).toEqual({ sent: true })
    expect(await socket.send(to('peer.example'))).toEqual({ sent: true })
    expect(await socket.send(to('peer.example'))).toEqual(MISSING)
    expect(reached).toEqual([PEER, '1.2.3.4'])
  })

  it('picks the address each socket can reach, for the first datagram and for the next ones', async () => {
    const resolve = async (): Promise<readonly string[]> => ['2606:4700::1111', PEER]
    for (const [family, name, literal] of [['ipv4', PEER, PEER], ['ipv6', '2606:4700::1111', '2606:4700::1111'], ['both', PEER, '2606:4700::1111']] as const) {
      const { socket, reached } = await sender({ resolve }, ['*:*'], family)
      for (const address of ['peer.example', 'peer.example', literal, literal]) expect(await socket.send(to(address))).toEqual({ sent: true })
      expect(reached).toEqual([name, name, literal, literal])
    }
  })

  it('hands on each datagram\'s own ttl, and none to the next', async () => {
    const ttls: Array<number | undefined> = []
    const { socket } = await sender({ bind: async () => okUdpSocket({ send: async ({ ttl }) => { ttls.push(ttl); return { sent: true } } }) })
    for (const ttl of [undefined, 3, undefined, 9]) await socket.send(ttl === undefined ? to(PEER) : { ...to(PEER), ttl })
    expect(ttls).toEqual([undefined, 3, undefined, 9])
  })

  it('judges a remembered address of this computer again as each datagram leaves', async () => {
    for (const [family, address] of [['ipv4', '127.0.0.1'], ['ipv6', '::1']] as const) {
      let held = false
      const { socket, left } = await sender({ loopbackGate: () => !held }, ['127.0.0.1:6881', '[::1]:6881'], family)
      expect(await socket.send(to(address, 1))).toEqual({ sent: true })
      expect(await socket.send(to(address, 2))).toEqual({ sent: true })
      held = true
      // Told what a closed port tells, and nothing leaves.
      expect(await socket.send(to(address, 3))).toEqual({ sent: true })
      expect(left).toEqual([1, 2])
      expect(await socket.send(to('::ffff:127.0.0.1', 4)), 'written as IPv6, it is not the address granted').toEqual(DENIED)
    }
  })
})

describe('udp.send -- the order datagrams leave in', () => {
  it('keeps the order for one peer while the first is still being decided', async () => {
    const answers = new Map<string, boolean>()
    const { socket, left } = await sender({
      proxyConfigured: Object.assign(async (url: string) => {
        // The first question takes far longer than those after it.
        const slow = !answers.has(url)
        answers.set(url, false)
        if (slow) await new Promise((resolve) => { setTimeout(resolve, 20) })
        return false
      }, { known: (url: string) => answers.get(url) })
    })
    await Promise.all(numbers(30).map(async (n) => await socket.send(to(PEER, n))))
    expect(left).toEqual(numbers(30))
  })

  it('keeps it past one that was refused in between', async () => {
    const waits = [30, 1, 10]
    const answers = [PEER, '127.0.0.1', PEER]
    const { socket, left } = await sender({
      resolve: async () => {
        const answer = answers.shift() as string
        await new Promise((resolve) => { setTimeout(resolve, waits.shift()) })
        return [answer]
      }
    })
    const outcomes = await Promise.all(numbers(3).map(async (n) => await socket.send(to('peer.example', n))))
    expect(outcomes).toEqual([{ sent: true }, MISSING, { sent: true }])
    expect(left).toEqual([0, 2])
  })

  it('decides them at once, so that a name is not resolved one datagram after the other', async () => {
    let resolving = 0
    let most = 0
    const { socket } = await sender({
      resolve: async () => {
        most = Math.max(most, ++resolving)
        await new Promise((resolve) => { setTimeout(resolve, 5) })
        resolving--
        return [PEER]
      }
    })
    await Promise.all(numbers(8).map(async (n) => await socket.send(to('peer.example', n))))
    expect(most).toBe(8)
  })

  it('keeps it for one that is written after the refusal of the one before is told', async () => {
    const waits = [30, 1, 1]
    const answers = [PEER, '127.0.0.1', PEER]
    const { socket, left } = await sender({
      resolve: async () => {
        const answer = answers.shift() as string
        await new Promise((resolve) => { setTimeout(resolve, waits.shift()) })
        return [answer]
      }
    })
    const first = socket.send(to('peer.example', 0))
    expect(await socket.send(to('peer.example', 1))).toEqual(MISSING)
    await Promise.all([first, socket.send(to('peer.example', 2))])
    expect(left).toEqual([0, 2])
  })

  it('has no turn left to wait for once the one before is with the system, whether or not it has answered', async () => {
    const ask = vi.fn(async () => false)
    const { socket } = await sender({
      proxyConfigured: Object.assign(ask, { known: () => false }),
      bind: async () => okUdpSocket({ send: async () => await new Promise<never>(() => {}) })
    })
    void socket.send(to(PEER, 1))
    await new Promise((resolve) => { setTimeout(resolve, 1) })
    const asked = ask.mock.calls.length
    void socket.send(to(PEER, 2))
    await new Promise((resolve) => { setTimeout(resolve, 1) })
    expect(ask).toHaveBeenCalledTimes(asked)
  })

  it('does not hold up another peer behind a name that is slow', async () => {
    const { socket, left } = await sender({ resolve: async () => await new Promise<never>(() => {}) })
    void socket.send(to('slow.example', 1))
    expect(await socket.send(to(PEER, 2))).toEqual({ sent: true })
    expect(left).toEqual([2])
  })

  it('judges one that waited against the grant that stands when its turn comes', async () => {
    let answer: (addresses: string[]) => void = () => {}
    const { broker, socket, left, grantId } = await sender({ resolve: async () => await new Promise<string[]>((resolve) => { answer = resolve }) })
    const waiting = socket.send(to('peer.example', 1))
    await new Promise((resolve) => { setTimeout(resolve, 1) })
    await broker.revoke(APP, grantId)
    answer([PEER])
    expect(await waiting).toEqual(DENIED)
    expect(left).toEqual([])
  })

  it('is not sent where a route came in force while its name was being resolved', async () => {
    let routed = false
    const { socket, left } = await sender({
      routeFor: () => routed ? { provider: {} } as never : undefined,
      resolve: async () => { routed = true; return [PEER] }
    })
    expect(await socket.send(to('peer.example', 1))).toEqual(DENIED)
    expect(left).toEqual([])
  })

  it.each<[string, (proxied: () => void) => Partial<CreateBrokerOptions>]>([
    ['its name was being resolved', (proxied) => ({ resolve: async () => { proxied(); return [PEER] } })],
    ['the one before it was', (proxied) => {
      let slow = true
      return {
        resolve: async () => {
          if (slow) { slow = false; await new Promise((resolve) => { setTimeout(resolve, 10) }); proxied() }
          return [PEER]
        }
      }
    }]
  ])('asks about the proxy again after %s, since one may have come up meanwhile (T20)', async (_name, over) => {
    let proxy = false
    const { socket, left } = await sender({ proxyConfigured: Object.assign(async () => proxy, { known: () => proxy }), ...over(() => { proxy = true }) })
    expect(await Promise.all([1, 2].map(async (n) => await socket.send(to('peer.example', n))))).toEqual([DENIED, DENIED])
    expect(left).toEqual([])
  })
})
