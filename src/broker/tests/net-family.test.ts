import { createSocket } from 'node:dgram'
import type { Socket as DgramSocket } from 'node:dgram'
import { connect as netConnect, createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { connect as tlsConnect } from 'node:tls'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker } from '../broker-contracts.js'
import type { IpFamily } from '../../contracts/index.js'
import { listenTcp, nodeFs } from '../adapters/node-adapters.js'
import { listenSecureTcp } from '../adapters/tls-listen-adapter.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { generateTlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'

// `family` against REAL sockets, through the broker: what each listener and
// socket reaches, what a peer's address looks like to the app, and that a rule
// written for one address holds for that address and no other spelling of it.

const DECLARED = {
  net: {
    tcp: { listen: { network: ['20000-65535'] } },
    udp: { bind: { network: ['20000-65535'] }, send: ['*:*'] }
  }
}
const LAN4 = Object.values(networkInterfaces()).flat().find((entry) => entry !== undefined && entry.family === 'IPv4' && !entry.internal)?.address

const closers: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close() })

function realBroker (): Broker {
  return createBroker(baseDeps({ bind: bindUdp, listen: listenTcp, listenSecure: listenSecureTcp, fs: nodeFs('/tmp/orivon-net-family-unused') }))
}

async function granted (send: string[] = []): Promise<Broker> {
  const broker = realBroker()
  broker.registerApp(APP, manifestWith(DECLARED))
  await broker.grant(APP, 'tcp.listen.network', ['20000-65535'])
  await broker.grant(APP, 'udp.bind.network', ['20000-65535'])
  if (send.length > 0) await broker.grant(APP, 'udp.send', send)
  return broker
}

async function reaches (host: string, port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = netConnect({ host, port })
    const done = (ok: boolean): void => { socket.destroy(); resolve(ok) }
    socket.once('connect', () => { done(true) })
    socket.once('error', () => { done(false) })
    socket.setTimeout(1000, () => { done(false) })
  })
}

async function peerSocket (host: string): Promise<{ socket: DgramSocket, port: number, next: () => Promise<string | undefined> }> {
  const socket = createSocket(host.includes(':') ? 'udp6' : 'udp4')
  await new Promise<void>((resolve) => { socket.bind(0, host, resolve) })
  closers.push(() => { socket.close() })
  const got: string[] = []
  socket.on('message', (data) => { got.push(data.toString()) })
  const next = async (): Promise<string | undefined> => {
    for (let waited = 0; waited < 400 && got.length === 0; waited += 20) await new Promise((resolve) => setTimeout(resolve, 20))
    return got.shift()
  }
  return { socket, port: socket.address().port, next }
}

describe('listen with a family', () => {
  const cases: ReadonlyArray<{ family: IpFamily | undefined, address: string, v4: boolean, v6: boolean }> = [
    { family: undefined, address: '127.0.0.1', v4: true, v6: false },
    { family: 'ipv4', address: '127.0.0.1', v4: true, v6: false },
    { family: 'ipv6', address: '::1', v4: false, v6: true },
    { family: 'both', address: '::1', v4: true, v6: true }
  ]
  for (const { family, address, v4, v6 } of cases) {
    it(`local, family ${String(family)}: reports ${address}, IPv4 ${String(v4)}, IPv6 ${String(v6)}, and nothing from the LAN`, async () => {
      const broker = await granted()
      const server = await broker.net.listen(APP, family === undefined ? { port: 0 } : { port: 0, family })
      closers.push(async () => { await server.close() })
      expect(server.localAddress).toBe(address)
      expect(await reaches('127.0.0.1', server.localPort)).toBe(v4)
      expect(await reaches('::1', server.localPort)).toBe(v6)
      if (LAN4 !== undefined) expect(await reaches(LAN4, server.localPort)).toBe(false)
    })
  }

  it("'both' delivers each peer under its ordinary address, never a mapped one, and closing closes both", async () => {
    const broker = await granted()
    const server = await broker.net.listen(APP, { port: 0, scope: 'network', family: 'both' })
    expect(server.localAddress).toBe('::')
    const connections = server.connections.getReader()
    for (const [host, seen] of [['127.0.0.1', '127.0.0.1'], ['::1', '::1'], ...(LAN4 === undefined ? [] : [[LAN4, LAN4]])] as const) {
      const socket = netConnect({ host, port: server.localPort })
      closers.push(() => { socket.destroy() })
      const accepted = (await connections.read()).value
      expect(accepted?.remoteAddress).toBe(seen)
      expect(accepted?.localAddress).toBe(seen)
    }
    connections.releaseLock()
    await server.close()
    expect(await reaches('127.0.0.1', server.localPort)).toBe(false)
    expect(await reaches('::1', server.localPort)).toBe(false)
  })

  it('a named port taken in either family fails with EADDRINUSE and leaves nothing bound', async () => {
    for (const [taken, other] of [['127.0.0.1', '::1'], ['::1', '127.0.0.1']] as const) {
      const holder = createServer()
      await new Promise<void>((resolve) => { holder.listen({ port: 0, host: taken, ipv6Only: true }, resolve) })
      closers.push(async () => await new Promise<void>((resolve) => { holder.close(() => resolve()) }))
      const port = (holder.address() as { port: number }).port
      const broker = await granted()
      await expect(broker.net.listen(APP, { port, family: 'both' })).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
      expect(await reaches(other, port)).toBe(false)
    }
  })

  it('refuses a family that is not one of the three as invalid', async () => {
    const broker = await granted()
    for (const family of ['IPv6', 'dual', 6]) {
      await expect(broker.net.listen(APP, { port: 0, family: family as IpFamily })).rejects.toMatchObject({ code: 'invalid' })
      await expect(broker.net.udpBind(APP, { port: 0, family: family as IpFamily })).rejects.toMatchObject({ code: 'invalid' })
    }
  })

  it('records the port for the page to load from only when the IPv4 port is held (web.embed, media)', async () => {
    const broker = await granted()
    const six = await broker.net.listen(APP, { port: 0, family: 'ipv6' })
    const both = await broker.net.listen(APP, { port: 0, family: 'both' })
    closers.push(async () => { await six.close(); await both.close() })
    expect(broker.embed.holdsListenerSync(APP, six.localPort)).toBe(false)
    expect(broker.embed.holdsListenerSync(APP, both.localPort)).toBe(true)
  })

  it('listenSecure takes the same family', async () => {
    const tls = generateTlsFixture()
    const broker = await granted()
    const server = await broker.net.listenSecure(APP, { port: 0, family: 'both', cert: tls.leafCert, key: tls.leafKey })
    closers.push(async () => { await server.close() })
    expect(server.localAddress).toBe('::1')
    const connections = server.connections.getReader()
    for (const host of ['127.0.0.1', '::1']) {
      const socket = tlsConnect({ host, port: server.localPort, servername: 'localhost', ca: tls.caCert })
      socket.on('error', () => {})
      closers.push(() => { socket.destroy() })
      expect((await connections.read()).value?.remoteAddress).toBe(host)
    }
  })
})

describe('udpBind with a family: an IPv4 rule holds for the same peer on the shared socket', () => {
  it("receives an IPv4 peer under its ordinary address and sends to it under an IPv4 rule; the rule covers no other spelling of it", async () => {
    const four = await peerSocket('127.0.0.1')
    const six = await peerSocket('::1')
    const broker = await granted([`127.0.0.1:${String(four.port)}`])
    const socket = await broker.net.udpBind(APP, { port: 0, family: 'both' })
    closers.push(async () => { await socket.close() })
    expect(socket.localAddress).toBe('::1')

    const reader = socket.readable.getReader()
    four.socket.send('in4', socket.localPort, '127.0.0.1')
    expect((await reader.read()).value).toMatchObject({ address: '127.0.0.1', port: four.port, family: 'IPv4' })
    six.socket.send('in6', socket.localPort, '::1')
    expect((await reader.read()).value).toMatchObject({ address: '::1', port: six.port, family: 'IPv6' })

    const send = async (address: string, port: number): Promise<unknown> => await socket.send({ data: Buffer.from('out'), address, port, family: 'IPv4' })
    expect(await send('127.0.0.1', four.port)).toEqual({ sent: true })
    expect(await four.next()).toBe('out')
    expect(await send('::ffff:127.0.0.1', four.port)).toMatchObject({ sent: false, code: 'denied' })
    expect(await send('::1', six.port)).toMatchObject({ sent: false, code: 'denied' })
    expect(await send('127.0.0.1', six.port)).toMatchObject({ sent: false, code: 'denied' })
    expect(await four.next()).toBeUndefined()
    expect(await six.next()).toBeUndefined()
  })

  it('an IPv6 rule sends from the shared socket, and a localhost rule reaches the loopback of the socket\'s family', async () => {
    const six = await peerSocket('::1')
    const broker = await granted([`[::1]:${String(six.port)}`, `localhost:${String(six.port)}`])
    for (const family of ['both', 'ipv6'] as const) {
      const socket = await broker.net.udpBind(APP, { port: 0, family })
      closers.push(async () => { await socket.close() })
      expect(await socket.send({ data: Buffer.from(family), address: '::1', port: six.port, family: 'IPv6' })).toEqual({ sent: true })
      expect(await six.next()).toBe(family)
    }
    const only6 = await broker.net.udpBind(APP, { port: 0, family: 'ipv6' })
    closers.push(async () => { await only6.close() })
    expect(await only6.send({ data: Buffer.from('name'), address: 'localhost', port: six.port, family: 'IPv6' })).toEqual({ sent: true })
    expect(await six.next()).toBe('name')
  })

  it('an ipv6 socket takes nothing sent to 127.0.0.1, and a named port taken in one family fails a both bind', async () => {
    const broker = await granted()
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'network', family: 'ipv6' })
    closers.push(async () => { await socket.close() })
    expect(socket.localAddress).toBe('::')
    const reader = socket.readable.getReader()
    const four = await peerSocket('127.0.0.1')
    four.socket.send('v4', socket.localPort, '127.0.0.1')
    const six = await peerSocket('::1')
    six.socket.send('v6', socket.localPort, '::1')
    expect((await reader.read()).value?.address).toBe('::1')

    const holder = await peerSocket('::1')
    await expect(broker.net.udpBind(APP, { port: holder.port, family: 'both' })).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
  })
})

describe('udp.send over IPv6: a wildcard reaches no address that is not a public one', () => {
  it("refuses loopback, unspecified, link-local (with or without a zone), unique-local, multicast and mapped spellings under '*:*'", async () => {
    const broker = await granted(['*:*'])
    const socket = await broker.net.udpBind(APP, { port: 0, family: 'both' })
    closers.push(async () => { await socket.close() })
    for (const address of ['::1', '::', 'fe80::1', 'fe80::1%lo', 'fd00::1', 'ff02::1', '::ffff:127.0.0.1', '::ffff:192.168.1.1']) {
      const answer = await socket.send({ data: Buffer.from('x'), address, port: 40000, family: 'IPv6' })
      expect(answer, address).toMatchObject({ sent: false, code: 'denied' })
    }
  })
})
