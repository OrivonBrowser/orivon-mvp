// A chosen address, a shared port, a port to leave from and multicast, asked by the way of the page that calls: a page in a
// tunnel gets none of them, a page of the same website beside it none that would tell what the tunnel hides, and an
// integration behind the system's proxy none that its stand-in socket does not hold. docs/architecture/egress.md has the rows.

import { describe, expect, it, vi } from 'vitest'
import type { Datagram } from '../../contracts/index.js'
import type { BoundMulticast, Broker, CreateBrokerOptions } from '../broker-contracts.js'
import { createBroker } from '../index.js'
import { failure, http, NODE, via, world } from '../system-proxy/tests/integration-ways.test-helpers.js'
import { APP, baseDeps, manifestWith, okListenedServer, okSecureSocket, okSocket, okUdpSocket } from './index.test-helpers.js'
import { recordedRoute } from './net-route.test-helpers.js'

const HERE = '192.168.1.20'
const NOT_HERE = '192.168.1.21'
const TABLE = { eth0: [{ address: HERE, family: 'IPv4', internal: false, mac: 'a4:00:11:22:33:44', netmask: '255.255.255.0' }] }
const DECLARED = {
  net: {
    tcp: { listen: { network: ['8000'] }, connect: ['*:*'] },
    https: { connect: ['*:443'] },
    udp: { bind: { local: ['7100'], network: ['5353', '8100'] }, send: ['*:*'], discovery: true as const }
  }
}
const GROUP = '224.0.0.251'
const toGroup = (address = GROUP): Datagram => ({ data: new Uint8Array([1]), address, port: 5353, family: 'IPv4' })

function multicastInto (log: string[]): BoundMulticast {
  return {
    families: ['IPv4'],
    join: (_family, group) => { log.push(`join ${group}`) },
    leave: (_family, group) => { log.push(`leave ${group}`) },
    setInterface: () => { log.push('interface') },
    setLoopback: () => { log.push('loopback') },
    allowBroadcast: () => { log.push('broadcast') }
  }
}

/** A website whose page `in` is in a tunnel and whose page `out` is in none; `log` is all that reached the system. */
async function website (deps: Partial<CreateBrokerOptions> = {}): Promise<{ broker: Broker, log: string[] }> {
  const log: string[] = []
  const { route } = recordedRoute()
  const broker = createBroker(baseDeps({
    interfaces: () => TABLE,
    routeFor: (_key, way) => way === 'in' ? route : undefined,
    resolve: async () => ['93.184.216.34'],
    dial: async () => { log.push('tcp'); return okSocket() },
    dialSecure: async () => { log.push('tls'); return okSecureSocket() },
    listen: async (_ranges, _signal, scope) => { log.push(`listen ${scope}`); return okListenedServer({ localPort: 8000 }) },
    bind: async (ranges, _signal, scope) => {
      log.push(`bind ${scope}`)
      return okUdpSocket({ localPort: ranges[0]?.lo ?? 8100, multicast: multicastInto(log), send: async ({ address }) => { log.push(`send ${address}`); return { sent: true } } })
    },
    ...deps
  }))
  broker.registerApp(APP, manifestWith(DECLARED))
  await broker.grant(APP, 'tcp.connect', ['*:*'])
  await broker.grant(APP, 'https.connect', ['*:443'])
  await broker.grant(APP, 'tcp.listen.network', ['8000'])
  await broker.grant(APP, 'udp.bind.local', ['7100'])
  await broker.grant(APP, 'udp.bind.network', ['5353', '8100'])
  await broker.grant(APP, 'udp.send', ['*:*'])
  await broker.grant(APP, 'udp.discovery', [])
  return { broker, log }
}

describe('a page in a tunnel', () => {
  it('opens no address of this computer on the network and shares no port, and is told nothing of which addresses it has', async () => {
    const { broker, log } = await website()
    for (const address of [HERE, NOT_HERE]) {
      expect((await failure(broker.net.listen(APP, { port: 8000, scope: 'network', address }, 'in'))).code, address).toBe('denied')
      expect((await failure(broker.net.udpBind(APP, { port: 8100, scope: 'network', address }, 'in'))).code, address).toBe('denied')
    }
    expect((await failure(broker.net.udpBind(APP, { port: 5353, scope: 'network', reuseAddress: true }, 'in'))).code).toBe('denied')
    expect(log).toEqual([])
  })

  it('leaves from no port of its choosing, and reaches this computer from one', async () => {
    const { broker, log } = await website()
    expect((await failure(broker.net.connect(APP, { host: 'peer.example', port: 443, localPort: 40_000 }, 'in'))).code).toBe('denied')
    expect((await failure(broker.net.connectSecure(APP, { host: 'peer.example', port: 443, localPort: 40_000 }, 'in'))).code).toBe('denied')
    expect(log).toEqual([])
    await broker.grant(APP, 'tcp.connect', ['127.0.0.1:9000'])
    await broker.net.connect(APP, { host: '127.0.0.1', port: 9000, localPort: 40_000 }, 'in')
    expect(log).toEqual(['tcp'])
  })

  it('joins no group and sends to none, nor to everyone, from the one socket it may have', async () => {
    const { broker, log } = await website()
    const socket = await broker.net.udpBind(APP, { port: 7100 }, 'in')
    log.length = 0
    for (const attempt of [socket.joinGroup?.(GROUP), socket.setMulticastInterface?.(HERE), socket.setMulticastLoopback?.(true)]) {
      expect((await failure(attempt ?? Promise.resolve())).code).toBe('denied')
    }
    for (const address of [GROUP, '255.255.255.255', '192.168.1.255']) expect(await socket.send(toGroup(address)), address).toEqual({ sent: false, code: 'denied' })
    expect(log).toEqual([])
  })
})

describe('a page of the website in no tunnel', () => {
  it('joins and sends nothing once a tunnel comes to its own way, however its socket was opened', async () => {
    const { route } = recordedRoute()
    let moved = false
    const { broker, log } = await website({ routeFor: (_key, way) => moved && way === 'out' ? route : undefined })
    const socket = await broker.net.udpBind(APP, { port: 8100, scope: 'network' }, 'out')
    log.length = 0
    moved = true
    expect((await failure(socket.joinGroup?.(GROUP) ?? Promise.resolve())).code).toBe('denied')
    expect(await socket.send(toGroup())).toEqual({ sent: false, code: 'denied' })
    expect(log).toEqual([])
  })

  it('has all of it, beside a page that is in one', async () => {
    const { broker, log } = await website()
    await broker.net.listen(APP, { port: 8000, scope: 'network', address: HERE }, 'out')
    const socket = await broker.net.udpBind(APP, { port: 8100, scope: 'network' }, 'out')
    await socket.joinGroup?.(GROUP)
    expect(await socket.send(toGroup())).toEqual({ sent: true })
    expect(log).toEqual(['listen network', 'bind network', `join ${GROUP}`, `send ${GROUP}`])
  })

  it('is told of no address that this computer has it, and joins nothing, while a tab shows the website in a tunnel', async () => {
    let shown = false
    const { broker, log } = await website({ tunnelledByTab: () => shown })
    const socket = await broker.net.udpBind(APP, { port: 8100, scope: 'network' }, 'out')
    shown = true
    log.length = 0
    const answers = await Promise.all([HERE, NOT_HERE].map(async (address) => {
      const { code, platformCode, message } = await failure(broker.net.listen(APP, { port: 8000, scope: 'network', address }, 'out'))
      return { code, platformCode, message }
    }))
    expect(answers[0]).toMatchObject({ code: 'unreachable', platformCode: 'EADDRNOTAVAIL' })
    expect(answers[0]).toEqual(answers[1])
    expect((await failure(socket.joinGroup?.(GROUP) ?? Promise.resolve())).code).toBe('denied')
    expect(await socket.send(toGroup())).toEqual({ sent: false, code: 'denied' })
    expect(log).toEqual([])
    shown = false
    await expect(socket.joinGroup?.(GROUP)).resolves.toBeUndefined()
  })
})

describe('an integration', () => {
  it('behind the system\'s proxy opens no chosen address and shares no port: its stand-in holds neither', async () => {
    const bind = vi.fn(async () => okUdpSocket())
    const w = await world(via(http(1)), { deps: { bind, interfaces: () => TABLE } })
    await w.broker.grant(NODE, 'udp.discovery', [])
    for (const opts of [{ port: 5000, address: HERE }, { port: 5000, address: NOT_HERE }, { port: 5353, reuseAddress: true }]) {
      expect((await failure(w.broker.net.udpBind(NODE, { scope: 'network', ...opts }))).code).toBe('denied')
    }
    const standIn = await w.broker.net.udpBind(NODE, { port: 5000, scope: 'network' })
    expect((await failure(standIn.joinGroup?.(GROUP) ?? Promise.resolve())).code).toBe('denied')
    expect(await standIn.send(toGroup())).toEqual({ sent: false, code: 'denied' })
    expect(bind).not.toHaveBeenCalled()
  })

  it('loses a socket that holds a group when its own grant is withdrawn, as a site does', async () => {
    const log: string[] = []
    const w = await world({ kind: 'direct' }, { deps: { bind: async () => okUdpSocket({ multicast: multicastInto(log) }), interfaces: () => TABLE, proxyConfigured: async () => false } })
    w.applies = false
    await w.broker.grant(NODE, 'udp.discovery', [])
    const socket = await w.broker.net.udpBind(NODE, { port: 5000, scope: 'network' })
    await socket.joinGroup?.(GROUP)
    expect(log).toEqual([`join ${GROUP}`])
    const ended = socket.closed.then(() => 'closed', (error: { code: string }) => error.code)
    await w.broker.revoke(NODE, (await w.broker.app.grants(NODE)).find(({ capability }) => capability === 'udp.discovery')?.id ?? '')
    expect(await ended).toBe('revoked')
  })
})
