import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { APP, baseDeps, manifestWith, okSocket } from './index.test-helpers.js'

// Who may ask for this computer's addresses (`orivon.net.localAddresses`):
// which addresses is ../policy/tests/local-addresses.test.ts's.

const DECLARED = {
  net: {
    tcp: { listen: { local: ['7000-7001'], network: ['8000-8001'] }, connect: ['*:*'] },
    udp: { bind: { local: ['7100'], network: ['8100'] }, send: ['*:*'] }
  }
}
const TABLE = { eth0: [{ address: '192.168.1.20', family: 'IPv4', internal: false, mac: 'a4:00:11:22:33:44', netmask: '255.255.255.0' }] }
const ANSWER = [{ address: '192.168.1.20', family: 'IPv4' }]

async function holding (kinds: ReadonlyArray<[Parameters<Broker['grant']>[1], string[]]>, deps: Partial<CreateBrokerOptions> = {}): Promise<Broker> {
  const broker = createBroker(baseDeps({ interfaces: () => TABLE, ...deps }))
  broker.registerApp(APP, manifestWith(DECLARED))
  for (const [kind, patterns] of kinds) await broker.grant(APP, kind, patterns)
  return broker
}

describe('net.localAddresses', () => {
  it('is denied with no grant, and with every grant that does not reach from the network', async () => {
    for (const kinds of [[], [['tcp.listen.local', ['7000-7001']], ['udp.bind.local', ['7100']], ['tcp.connect', ['*:*']], ['udp.send', ['*:*']]]] as const) {
      const broker = await holding(kinds as never)
      await expect(broker.net.localAddresses(APP)).rejects.toMatchObject({ code: 'denied' })
    }
  })

  it('answers a site that holds tcp.listen.network or udp.bind.network', async () => {
    await expect((await holding([['tcp.listen.network', ['8000-8001']]])).net.localAddresses(APP)).resolves.toEqual(ANSWER)
    await expect((await holding([['udp.bind.network', ['8100']]])).net.localAddresses(APP)).resolves.toEqual(ANSWER)
  })

  it('is empty behind a system proxy and for a routed app, where a network listener is refused', async () => {
    const proxied = await holding([['udp.bind.network', ['8100']]], { proxyConfigured: async () => true })
    await expect(proxied.net.localAddresses(APP)).resolves.toEqual([])
    await expect(proxied.net.udpBind(APP, { port: 8100, scope: 'network' })).rejects.toMatchObject({ code: 'denied' })

    const routed = await holding([['udp.bind.network', ['8100']]], { routeFor: () => ({} as never) })
    await expect(routed.net.localAddresses(APP)).resolves.toEqual([])
  })

  it('is empty while a tab sends the site through a tunnel, and does not read the computer', async () => {
    const interfaces = vi.fn(() => TABLE)
    const broker = await holding([['udp.bind.network', ['8100']]], { interfaces, tunnelledByTab: (origin) => origin === APP })
    await expect(broker.net.localAddresses(APP)).resolves.toEqual([])
    expect(interfaces).not.toHaveBeenCalled()
  })

  it('is empty for a page that runs in a tunnel while its website has no route, and answers its page in no tunnel', async () => {
    const interfaces = vi.fn(() => TABLE)
    const broker = await holding([['udp.bind.network', ['8100']]], { interfaces, routeFor: (_key, way) => way === undefined || way === 'own' ? undefined : {} as never })
    for (const way of ['socks5', 'unknown']) await expect(broker.net.localAddresses(APP, way), way).resolves.toEqual([])
    expect(interfaces).not.toHaveBeenCalled()
    await expect(broker.net.localAddresses(APP, 'own')).resolves.toEqual(ANSWER)
  })

  it('is empty when a route or a tab\'s tunnel comes into force while the proxy is asked about', async () => {
    for (const way of ['route', 'tab'] as const) {
      let moved = false
      const broker = await holding([['udp.bind.network', ['8100']]], {
        proxyConfigured: async () => { moved = true; return false },
        ...(way === 'route' ? { routeFor: () => moved ? {} as never : undefined } : { tunnelledByTab: () => moved })
      })
      await expect(broker.net.localAddresses(APP), way).resolves.toEqual([])
      expect(moved).toBe(true)
    }
  })

  it('is denied when the grant goes while the proxy is asked about', async () => {
    const broker: Broker = await holding([['udp.bind.network', ['8100']]], {
      proxyConfigured: async () => {
        for (const grant of await broker.app.grants(APP)) await broker.revoke(APP, grant.id)
        return false
      }
    })
    await expect(broker.net.localAddresses(APP)).rejects.toMatchObject({ code: 'denied' })
  })

  it('is denied again once the grant is revoked', async () => {
    const broker = await holding([['udp.bind.network', ['8100']]])
    for (const grant of await broker.app.grants(APP)) await broker.revoke(APP, grant.id)
    await expect(broker.net.localAddresses(APP)).rejects.toMatchObject({ code: 'denied' })
  })
})

describe('a connection\'s own local address', () => {
  const dialed = async (kinds: ReadonlyArray<[Parameters<Broker['grant']>[1], string[]]>, localAddress: string): Promise<string> => {
    const broker = await holding(kinds, { dial: async () => okSocket({ localAddress }) })
    return (await broker.net.connect(APP, { host: '93.184.216.34', port: 443 })).localAddress
  }

  it('is this computer\'s network address only for a site that localAddresses would tell', async () => {
    await expect(dialed([['tcp.connect', ['*:*']]], '192.168.1.20')).resolves.toBe('')
    await expect(dialed([['tcp.connect', ['*:*']], ['tcp.listen.network', ['8000-8001']]], '192.168.1.20')).resolves.toBe('192.168.1.20')
  })

  it('is the loopback one for anybody', async () => {
    await expect(dialed([['tcp.connect', ['*:*']]], '127.0.0.1')).resolves.toBe('127.0.0.1')
    await expect(dialed([['tcp.connect', ['*:*']]], '::1')).resolves.toBe('::1')
  })
})
