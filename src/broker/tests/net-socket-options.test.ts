import { describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { APP, baseDeps, manifestWith, okListenedServer, okSocket, okUdpSocket } from './index.test-helpers.js'

// Which address `listen` and `udpBind` may be asked to open, and which port
// `connect` may leave from; what the sockets then do is
// ../adapters/tests/socket-options.test.ts's.

const OTHER = 'https://other.example'
const DECLARED = {
  net: {
    tcp: { listen: { local: ['7000-7001'], network: ['8000-8001'] }, connect: ['*:*'] },
    udp: { bind: { local: ['7100'], network: ['8100'] }, send: ['*:*'] }
  }
}
const TABLE = { eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, mac: 'a4:00:11:22:33:44', netmask: '255.255.255.0' }] }

async function granted (deps: Partial<CreateBrokerOptions> = {}, origins: readonly string[] = [APP]): Promise<{ broker: Broker, opened: unknown[][] }> {
  const opened: unknown[][] = []
  const broker = createBroker(baseDeps({
    interfaces: () => TABLE,
    listen: async (...args) => { opened.push(args.slice(2)); return okListenedServer({ localPort: 7000 }) },
    bind: async (...args) => { opened.push(args.slice(2)); return okUdpSocket() },
    dial: async (...args) => { opened.push(args.slice(3)); return okSocket() },
    resolve: async () => ['93.184.216.34'],
    ...deps
  }))
  for (const origin of origins) {
    broker.registerApp(origin, manifestWith(DECLARED))
    await broker.grant(origin, 'tcp.listen.local', ['7000-7001'])
    await broker.grant(origin, 'tcp.listen.network', ['8000-8001'])
    await broker.grant(origin, 'udp.bind.local', ['7100'])
    await broker.grant(origin, 'tcp.connect', ['*:*'])
  }
  return { broker, opened }
}

describe('a chosen listen address', () => {
  it('opens loopback under local and an address of the computer under network, the family following it', async () => {
    const { broker, opened } = await granted()
    await broker.net.listen(APP, { port: 7000, address: '127.0.0.2' })
    await broker.net.udpBind(APP, { port: 7100, address: '0:0::1' })
    await broker.net.listen(APP, { port: 8000, scope: 'network', address: '192.168.1.20' })
    expect(opened.map((args) => [args[0], args[2], args[4]])).toEqual([
      ['local', 'ipv4', '127.0.0.2'],
      ['local', 'ipv6', '::1'],
      ['network', 'ipv4', '192.168.1.20']
    ])
  })

  it('is unreachable with EADDRNOTAVAIL for any other address', async () => {
    const { broker, opened } = await granted()
    for (const [scope, address] of [['local', '192.168.1.20'], ['local', '0.0.0.0'], ['local', '::'], ['local', '::ffff:127.0.0.1'], ['network', '127.0.0.1'], ['network', '10.9.9.9'], ['network', '0.0.0.0']] as const) {
      await expect(broker.net.listen(APP, { port: scope === 'local' ? 7000 : 8000, scope, address })).rejects.toMatchObject({ code: 'unreachable', platformCode: 'EADDRNOTAVAIL' })
      await expect(broker.net.udpBind(APP, { port: 7100, scope: 'local', address: '10.9.9.9' })).rejects.toMatchObject({ code: 'unreachable' })
    }
    expect(opened).toEqual([])
  })

  it('is invalid for a name, a short form, a zone or a family that does not fit', async () => {
    const { broker } = await granted()
    for (const opts of [{ address: 'localhost' }, { address: '127.1' }, { address: '::1%lo' }, { address: '[::1]' }, { address: '127.0.0.1', family: 'ipv6' }, { address: '::1', family: 'both' }] as const) {
      await expect(broker.net.listen(APP, { port: 7000, ...opts })).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('takes no port another site holds, on whatever address', async () => {
    const { broker } = await granted({}, [APP, OTHER])
    await broker.net.listen(APP, { port: 7000 })
    await broker.net.udpBind(APP, { port: 7100 })
    const taken = { code: 'limit', platformCode: 'EADDRINUSE' }
    await expect(broker.net.listen(OTHER, { port: 7000, address: '127.0.0.2' })).rejects.toMatchObject(taken)
    await expect(broker.net.udpBind(OTHER, { port: 7100, address: '127.0.0.2' })).rejects.toMatchObject(taken)
  })

  it('on another address holds nothing on 127.0.0.1 for the site\'s own IPv6 bind to claim', async () => {
    let own: unknown = 'unasked'
    const { broker } = await granted({
      listen: async (...args) => { own = args[5]?.(7000) ?? own; return okListenedServer({ localPort: 7000 }) }
    })
    await broker.net.listen(APP, { port: 7000, address: '127.0.0.2' })
    await broker.net.listen(APP, { port: 7000, family: 'ipv6' })
    expect(own).toBe('unasked')
    await broker.net.listen(APP, { port: 7000 })
    await broker.net.listen(APP, { port: 7000, family: 'ipv6' })
    expect(own).toBe('local')
  })

  it('behind a system proxy is refused the same way whether the computer has the address or not', async () => {
    const { broker, opened } = await granted({ proxyConfigured: async () => true })
    await broker.grant(APP, 'udp.bind.network', ['8100'])
    for (const address of ['192.168.1.20', '192.168.1.19']) {
      await expect(broker.net.listen(APP, { port: 8000, scope: 'network', address })).rejects.toMatchObject({ code: 'denied' })
      await expect(broker.net.udpBind(APP, { port: 8100, scope: 'network', address })).rejects.toMatchObject({ code: 'denied' })
    }
    expect(opened).toEqual([])
  })

  it('asks the grant of the scope first', async () => {
    const { broker } = await granted()
    await expect(broker.net.listen(APP, { port: 9999, address: '10.9.9.9' })).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('a chosen outgoing port', () => {
  it('reaches the dial, and only when asked for', async () => {
    const { broker, opened } = await granted()
    await broker.net.connect(APP, { host: 'example.com', port: 443 })
    await broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 40000 })
    expect(opened).toEqual([[], [40000]])
  })

  it('is invalid outside 1024 to 65535', async () => {
    const { broker } = await granted()
    for (const localPort of [0, 80, 1023, 65536, 2000.5]) {
      await expect(broker.net.connect(APP, { host: 'example.com', port: 443, localPort })).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('is never a port another site holds, or one Orivon listens on', async () => {
    const { broker } = await granted({ ownLoopbackPort: (port) => port === 50000 }, [APP, OTHER])
    const taken = { code: 'limit', platformCode: 'EADDRINUSE' }
    const socket = await broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 40000 })
    await expect(broker.net.connect(OTHER, { host: 'example.org', port: 443, localPort: 40000 })).rejects.toMatchObject(taken)
    await broker.net.connect(APP, { host: 'example.org', port: 443, localPort: 40000 })
    await expect(broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 50000 })).rejects.toMatchObject(taken)
    await broker.net.listen(APP, { port: 7000 })
    await expect(broker.net.connect(OTHER, { host: 'example.com', port: 443, localPort: 7000 })).rejects.toMatchObject(taken)
    await expect(broker.net.listen(OTHER, { port: 7000 })).rejects.toMatchObject(taken)
    await socket.close()
  })

  it('leaves another site\'s listener the ports that are free', async () => {
    let tried: unknown
    const { broker } = await granted({ listen: async (_ranges, _signal, _scope, taken) => { tried = [7000, 7001].filter((port) => taken?.(port) !== true); return okListenedServer({ localPort: 7001 }) } }, [APP, OTHER])
    await broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 7000 })
    await broker.net.listen(OTHER, { port: 0 })
    expect(tried).toEqual([7001])
  })

  it('is free for another site once the connection is closed', async () => {
    const { broker } = await granted({}, [APP, OTHER])
    const socket = await broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 40000 })
    await socket.close()
    await expect(broker.net.connect(OTHER, { host: 'example.com', port: 443, localPort: 40000 })).resolves.toBeDefined()
  })

  it('is denied through a proxy or tunnel', async () => {
    const { broker } = await granted({ routeFor: () => ({} as never) })
    await expect(broker.net.connect(APP, { host: 'example.com', port: 443, localPort: 40000 })).rejects.toMatchObject({ code: 'denied' })
  })
})
