// An IPv6-only socket takes what a program sends to `localhost`, so on a port
// another program holds on 127.0.0.1 it would take that program's traffic.
// Real sockets: the port counts as taken, unless the holder is this origin.

import { createSocket } from 'node:dgram'
import { connect, createServer } from 'node:net'
import { afterEach, describe, expect, it } from 'vitest'
import { createBroker } from '../index.js'
import type { Broker } from '../broker-contracts.js'
import type { BindScope } from '../../contracts/index.js'
import { listenTcp, nodeFs } from '../adapters/node-adapters.js'
import { listenSecureTcp } from '../adapters/tls-listen-adapter.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { generateTlsFixture } from '../adapters/tests/tls-adapter.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'

const OTHER = 'https://other.example.org'
const DECLARED = {
  net: {
    tcp: { listen: { network: ['20000-65535'] } },
    udp: { bind: { network: ['20000-65535'] } }
  }
}
const SCOPES: readonly BindScope[] = ['local', 'network']
const TAKEN = { code: 'limit', platformCode: 'EADDRINUSE' }

const closers: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => { for (const close of closers.splice(0).reverse()) await close() })

async function granted (): Promise<Broker> {
  const broker = createBroker(baseDeps({ bind: bindUdp, listen: listenTcp, listenSecure: listenSecureTcp, fs: nodeFs('/tmp/orivon-net-shadow-unused') }))
  for (const origin of [APP, OTHER]) {
    broker.registerApp(origin, manifestWith(DECLARED))
    await broker.grant(origin, 'tcp.listen.network', ['20000-65535'])
    await broker.grant(origin, 'udp.bind.network', ['20000-65535'])
  }
  return broker
}

/** A port in the granted range that another program holds on 127.0.0.1. */
async function foreignTcp (): Promise<number> {
  for (let port = 47400; ; port++) {
    const holder = createServer()
    const held = await new Promise<boolean>((resolve) => { holder.once('error', () => { resolve(false) }); holder.listen(port, '127.0.0.1', () => { resolve(true) }) })
    if (!held) continue
    closers.push(async () => await new Promise<void>((resolve) => { holder.close(() => { resolve() }) }))
    return port
  }
}

async function reaches (port: number): Promise<boolean> {
  return await new Promise((resolve) => {
    const socket = connect({ host: '::1', port })
    const done = (ok: boolean): void => { socket.destroy(); resolve(ok) }
    socket.once('connect', () => { done(true) })
    socket.once('error', () => { done(false) })
  })
}

describe("an ipv6 bind on a port another program holds on 127.0.0.1", () => {
  for (const scope of SCOPES) {
    it(`listen and listenSecure, ${scope}: the port is taken and ::1 stays closed`, async () => {
      const tls = generateTlsFixture()
      const broker = await granted()
      const port = await foreignTcp()
      await expect(broker.net.listen(APP, { port, scope, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
      await expect(broker.net.listenSecure(APP, { port, scope, family: 'ipv6', cert: tls.leafCert, key: tls.leafKey })).rejects.toMatchObject(TAKEN)
      expect(await reaches(port)).toBe(false)
    })

    it(`udpBind, ${scope}: the port is taken`, async () => {
      const broker = await granted()
      const holder = createSocket('udp4')
      await new Promise<void>((resolve) => { holder.bind(0, '127.0.0.1', resolve) })
      closers.push(() => { holder.close() })
      await expect(broker.net.udpBind(APP, { port: holder.address().port, scope, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
    })
  }

  it('a port this origin listens on over IPv4 is its own to take on IPv6 too, and no other origin\'s', async () => {
    const broker = await granted()
    for (const scope of SCOPES) {
      const four = await broker.net.listen(APP, { port: 0, scope })
      closers.push(async () => { await four.close() })
      await expect(broker.net.listen(OTHER, { port: four.localPort, scope, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
      const six = await broker.net.listen(APP, { port: four.localPort, scope, family: 'ipv6' })
      closers.push(async () => { await six.close() })
      expect(six.localPort).toBe(four.localPort)
    }
  })

  it('the same for a udp socket of this origin, and of no other', async () => {
    const broker = await granted()
    const four = await broker.net.udpBind(APP, { port: 0 })
    closers.push(async () => { await four.close() })
    await expect(broker.net.udpBind(OTHER, { port: four.localPort, family: 'ipv6' })).rejects.toMatchObject(TAKEN)
    const six = await broker.net.udpBind(APP, { port: four.localPort, family: 'ipv6' })
    closers.push(async () => { await six.close() })
    expect(six.localPort).toBe(four.localPort)
  })
})
