import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker, BoundMulticast, CreateBrokerOptions } from '../broker-contracts.js'
import type { Datagram } from '../../contracts/index.js'
import { APP, baseDeps, manifestWith, okUdpSocket } from './index.test-helpers.js'

// Who may join a group, send to one or share a port (`udp.discovery`), over a
// fake socket; which groups and cards is ../policy/tests/discovery.test.ts's,
// and the real sockets are ../adapters/tests/udp-multicast.test.ts's.

const OTHER = 'https://other.example'
const DECLARED = { net: { udp: { bind: { local: ['5353', '8100'], network: ['1900', '5353', '8100'] }, send: ['*:*'], discovery: true as const } } }
const TABLE = { eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, mac: 'a4:00:11:22:33:44', netmask: '255.255.255.0' }] }

interface Fake { log: string[], reused: boolean[] }

function fakeDeps (fake: Fake, deps: Partial<CreateBrokerOptions> = {}): CreateBrokerOptions {
  const multicast: BoundMulticast = {
    families: ['IPv4'],
    join: (_family, group, card) => { fake.log.push(`join ${group} ${card}`) },
    leave: (_family, group, card) => { fake.log.push(`leave ${group} ${card}`) },
    setInterface: (_family, card) => { fake.log.push(`interface ${card}`) },
    setLoopback: (on) => { fake.log.push(`loopback ${String(on)}`) },
    allowBroadcast: () => { fake.log.push('broadcast allowed') }
  }
  return baseDeps({
    interfaces: () => TABLE,
    bind: async (ranges, _signal, _scope, _taken, _family, _owns, _address, reuse) => {
      fake.reused.push(reuse === true)
      return okUdpSocket({
        localPort: ranges[0]?.lo ?? 8100,
        multicast,
        send: async (datagram) => { fake.log.push(`send ${datagram.address}`); return { sent: true } }
      })
    },
    ...deps
  })
}

async function holding (options: { discovery?: boolean, deps?: Partial<CreateBrokerOptions> } = {}): Promise<{ broker: Broker, fake: Fake }> {
  const fake: Fake = { log: [], reused: [] }
  const broker = createBroker(fakeDeps(fake, options.deps))
  for (const origin of [APP, OTHER]) {
    broker.registerApp(origin, manifestWith(DECLARED))
    await broker.grant(origin, 'udp.bind.network', ['1900', '5353', '8100'])
    await broker.grant(origin, 'udp.bind.local', ['5353', '8100'])
    await broker.grant(origin, 'udp.send', ['*:*'])
    if (options.discovery !== false) await broker.grant(origin, 'udp.discovery', [])
  }
  return { broker, fake }
}

const to = (address: string, extra: Partial<Datagram> = {}): Datagram => ({ data: new Uint8Array([1]), address, port: 5353, family: address.includes(':') ? 'IPv6' : 'IPv4', ...extra })
const open = async (broker: Broker, scope: 'local' | 'network' = 'network') => await broker.net.udpBind(APP, { port: 8100, scope })
/** The handle's send, which the contract types as the writable stream's sink. */
const send = async (socket: unknown, datagram: Datagram): Promise<unknown> => await (socket as { send: (d: Datagram) => Promise<unknown> }).send(datagram)

describe('udp.discovery', () => {
  it('is what joining and sending to a group or a broadcast address need: without it, refused as before', async () => {
    const { broker, fake } = await holding({ discovery: false })
    const socket = await open(broker)
    await expect(socket.joinGroup!('224.0.0.251')).rejects.toMatchObject({ code: 'denied' })
    await expect(socket.setMulticastInterface!('192.168.1.20')).rejects.toMatchObject({ code: 'denied' })
    await expect(socket.setMulticastLoopback!(false)).rejects.toMatchObject({ code: 'denied' })
    for (const address of ['224.0.0.251', '255.255.255.255', 'ff02::fb']) {
      expect(await send(socket, to(address)), address).toMatchObject({ sent: false, code: 'denied' })
    }
    expect(fake.log).toEqual([])
  })

  it('joins, sends to groups and broadcasts whatever udp.send says, and leaves', async () => {
    const { broker, fake } = await holding()
    const socket = await open(broker)
    await socket.joinGroup!('224.0.0.251')
    await socket.joinGroup!('224.0.0.251', { address: '192.168.1.20' })
    for (const address of ['224.0.0.251', '255.255.255.255', '192.168.1.255']) {
      expect(await send(socket, to(address)), address).toEqual({ sent: true })
    }
    await socket.leaveGroup!('224.0.0.251')
    await socket.leaveGroup!('224.0.0.251')
    expect(fake.log).toEqual([
      'join 224.0.0.251 192.168.1.20',
      'send 224.0.0.251', 'broadcast allowed', 'send 255.255.255.255', 'broadcast allowed', 'send 192.168.1.255',
      'leave 224.0.0.251 192.168.1.20'
    ])
  })

  it('is refused on a socket bound for this computer only', async () => {
    const { broker } = await holding()
    const socket = await open(broker, 'local')
    await expect(socket.joinGroup!('224.0.0.251')).rejects.toMatchObject({ code: 'denied' })
    expect(await send(socket, to('224.0.0.251'))).toMatchObject({ sent: false, code: 'denied' })
  })

  it('keeps to the local network, refuses what is not a group, and bounds a datagram', async () => {
    const { broker, fake } = await holding()
    const socket = await open(broker)
    await expect(socket.joinGroup!('ff0e::1')).rejects.toMatchObject({ code: 'denied' })
    await expect(socket.joinGroup!('192.168.1.9')).rejects.toMatchObject({ code: 'invalid' })
    await expect(socket.joinGroup!('ff02::fb')).rejects.toMatchObject({ code: 'invalid' })
    await expect(socket.joinGroup!('224.0.0.251', { address: '10.0.0.1' })).rejects.toMatchObject({ code: 'invalid' })
    expect(await send(socket, to('224.0.2.1'))).toMatchObject({ code: 'denied' })
    expect(await send(socket, to('239.1.1.1', { ttl: 5 }))).toMatchObject({ code: 'denied' })
    expect(await send(socket, to('ff02::fb%eth0'))).toMatchObject({ code: 'invalid' })
    expect(await send(socket, to('224.0.0.251', { data: new Uint8Array(9001) }))).toMatchObject({ code: 'invalid' })
    expect(fake.log).toEqual([])
    expect(await send(socket, to('239.1.1.1', { ttl: 4 }))).toEqual({ sent: true })
  })

  it('holds at most 20 groups a socket', async () => {
    const { broker } = await holding()
    const socket = await open(broker)
    for (let i = 1; i <= 20; i++) await socket.joinGroup!(`239.0.0.${String(i)}`)
    await expect(socket.joinGroup!('239.0.0.21')).rejects.toMatchObject({ code: 'limit' })
    await expect(socket.joinGroup!('239.0.0.1')).resolves.toBeUndefined()
  })

  it('paces what one app sends to everyone, across its sockets, and not what another app sends', async () => {
    let now = 1_000
    const { broker } = await holding({ deps: { now: () => now } })
    const [first, second] = [await open(broker), await open(broker)]
    for (let i = 0; i < 100; i++) expect(await send(i % 2 === 0 ? first : second, to('224.0.0.251'))).toEqual({ sent: true })
    expect(await send(first, to('224.0.0.251'))).toMatchObject({ code: 'limit' })
    expect(await send(await broker.net.udpBind(OTHER, { port: 5353, scope: 'network' }), to('224.0.0.251'))).toEqual({ sent: true })
    now += 1_000
    for (let i = 0; i < 50; i++) expect(await send(second, to('224.0.0.251'))).toEqual({ sent: true })
    expect(await send(second, to('224.0.0.251'))).toMatchObject({ code: 'limit' })
  })

  it('reads the network cards at most once a second, however much an app sends, and hears of a new network', async () => {
    let now = 5_000
    let reads = 0
    let table = TABLE
    const { broker, fake } = await holding({ deps: { now: () => now, interfaces: () => { reads += 1; return table } } })
    const socket = await open(broker)
    for (let i = 0; i < 300; i += 1) await send(socket, to('203.0.113.7'))
    expect(reads).toBe(1)

    table = { eth0: [{ ...TABLE.eth0[0]!, address: '10.1.2.3' }] }
    now += 1_000
    await send(socket, to('10.1.2.255'))
    expect(reads).toBe(2)
    expect(fake.log.slice(-2)).toEqual(['broadcast allowed', 'send 10.1.2.255'])
  })

  it('is refused while the app\'s traffic goes through a proxy that appeared after the bind', async () => {
    let proxied = false
    const { broker, fake } = await holding({ deps: { proxyConfigured: async () => proxied } })
    const socket = await open(broker)
    proxied = true
    await expect(socket.joinGroup!('224.0.0.251')).rejects.toMatchObject({ code: 'denied' })
    expect(await send(socket, to('224.0.0.251'))).toMatchObject({ code: 'denied' })
    expect(fake.log).toEqual([])
  })

  it('is refused when a tunnel comes on while the proxy is asked about', async () => {
    let routed = false
    let switching = false
    const { broker, fake } = await holding({ deps: { routeFor: () => routed ? ({} as never) : undefined, proxyConfigured: async () => { await Promise.resolve(); routed = switching; return false } } })
    const socket = await open(broker)
    switching = true
    expect(await send(socket, to('224.0.0.251'))).toMatchObject({ sent: false, code: 'denied' })
    routed = false
    await expect(socket.joinGroup!('224.0.0.251')).rejects.toMatchObject({ code: 'denied' })
    expect(fake.log).toEqual([])
  })

  it('closes a socket holding a group when the grant is withdrawn, and leaves one that never used it', async () => {
    const { broker } = await holding()
    const [joined, plain] = [await open(broker), await open(broker)]
    await joined.joinGroup!('224.0.0.251')
    const ended = joined.closed.then(() => 'closed', (error: { code: string }) => error.code)
    const grant = (await broker.app.grants(APP)).find((one) => one.capability === 'udp.discovery')
    await broker.revoke(APP, grant!.id)
    expect(await ended).toBe('revoked')
    expect(await send(plain, to('224.0.0.251'))).toMatchObject({ code: 'denied' })
  })
})

describe('udpBind with reuseAddress', () => {
  const reuse = async (broker: Broker, origin: string, port: number, scope: 'local' | 'network' = 'network') =>
    await broker.net.udpBind(origin, { port, scope, reuseAddress: true })

  it('shares a discovery port with the grant, on the network', async () => {
    const { broker, fake } = await holding()
    await reuse(broker, APP, 5353)
    await reuse(broker, APP, 5353)
    expect(fake.reused).toEqual([true, true])
  })

  it('is refused without the grant, for any other port, for port 0 and for this computer only', async () => {
    await expect(reuse((await holding({ discovery: false })).broker, APP, 5353)).rejects.toMatchObject({ code: 'denied' })
    const { broker, fake } = await holding()
    await expect(reuse(broker, APP, 8100)).rejects.toMatchObject({ code: 'denied' })
    await expect(reuse(broker, APP, 0)).rejects.toMatchObject({ code: 'denied' })
    await expect(reuse(broker, APP, 5353, 'local')).rejects.toMatchObject({ code: 'denied' })
    expect(fake.reused).toEqual([])
  })

  it('never shares a port another app holds, however that app bound it, and takes it once it is let go', async () => {
    const { broker } = await holding()
    const theirs = await broker.net.udpBind(OTHER, { port: 5353, scope: 'local' })
    await expect(reuse(broker, APP, 5353)).rejects.toMatchObject({ code: 'limit' })
    await theirs.close()
    const ours = await reuse(broker, APP, 5353)
    await expect(reuse(broker, OTHER, 5353)).rejects.toMatchObject({ code: 'limit' })
    await ours.close()
    await expect(reuse(broker, OTHER, 5353)).resolves.toBeDefined()
  })

  it('does not read its own claim on the port as one the app already held on IPv4', async () => {
    const answers: unknown[] = []
    const { broker } = await holding({ deps: { bind: async (_ranges, _signal, _scope, _taken, _family, owns) => { answers.push(owns?.(5353)); return okUdpSocket({ localPort: 5353 }) } } })
    await broker.net.udpBind(APP, { port: 5353, scope: 'network', family: 'ipv6', reuseAddress: true })
    await broker.net.udpBind(APP, { port: 5353, scope: 'network', family: 'ipv6', reuseAddress: true })
    expect(answers).toEqual([undefined, undefined])
  })

  it('closes the shared socket when the grant is withdrawn', async () => {
    const { broker } = await holding()
    const socket = await reuse(broker, APP, 1900)
    const ended = socket.closed.then(() => 'closed', (error: { code: string }) => error.code)
    const grant = (await broker.app.grants(APP)).find((one) => one.capability === 'udp.discovery')
    await broker.revoke(APP, grant!.id)
    expect(await ended).toBe('revoked')
  })
})
