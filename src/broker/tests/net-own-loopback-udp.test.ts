import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okUdpSocket } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { Datagram } from '../../contracts/index.js'

// The rule `net-own-loopback-ports.test.ts` states for a connection holds for a datagram: a loopback grant reaches the person's own services, never the
// loopback listeners Orivon runs itself or the ports another integration's declaration holds, and a socket may not be bound on a port held for another principal.

const OWN_PORT = 23456
const OTHER_PORT = 23457
const RANGE = '20000-32767'
const ownLoopbackPort: NonNullable<CreateBrokerOptions['ownLoopbackPort']> = (port) => port === OWN_PORT
const datagram = (overrides: Partial<Datagram> = {}): Datagram => ({ data: new Uint8Array([1]), address: '127.0.0.1', port: OTHER_PORT, family: 'IPv4', ...overrides })

async function brokerWith (deps: Partial<CreateBrokerOptions>): Promise<Broker> {
  const broker = createBroker(baseDeps(deps))
  broker.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [RANGE] }, send: [`127.0.0.1:${RANGE}`, `localhost:${RANGE}`, `[::1]:${RANGE}`] } } }))
  await broker.grant(APP, 'udp.bind.local', [RANGE])
  await broker.grant(APP, 'udp.send', [`127.0.0.1:${RANGE}`, `localhost:${RANGE}`, `[::1]:${RANGE}`])
  return broker
}

describe('orivon.net.udpBind keeps apps off Orivon\'s own loopback ports', () => {
  // A datagram to a port nothing listens on is reported sent: nothing tells the sender it went unheard. A held port reports the same, so a loopback grant cannot list the held ports by telling the
  // answers apart, and the datagram is dropped, never delivered.
  it.each(['127.0.0.1', '::1', 'localhost'])('drops a datagram to %s on a held port though the loopback grant covers it, reporting it sent as a datagram to a closed port is', async (address) => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = await brokerWith({ bind: async () => okUdpSocket({ send }), ownLoopbackPort })
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })

    expect(await socket.send(datagram({ address, port: OWN_PORT, family: address === '::1' ? 'IPv6' : 'IPv4' }))).toEqual({ sent: true })
    expect(send).not.toHaveBeenCalled()
  })

  it('still sends to another loopback port, and the held port on a public address is an ordinary datagram', async () => {
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = await brokerWith({ bind: async () => okUdpSocket({ send }), ownLoopbackPort })
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })
    expect(await socket.send(datagram())).toEqual({ sent: true })
    expect(send).toHaveBeenCalledTimes(1)

    const open = createBroker(baseDeps({ bind: async () => okUdpSocket({ send }), ownLoopbackPort }))
    open.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [RANGE] }, send: [`93.184.216.34:${String(OWN_PORT)}`] } } }))
    await open.grant(APP, 'udp.bind.local', [RANGE])
    await open.grant(APP, 'udp.send', [`93.184.216.34:${String(OWN_PORT)}`])
    expect(await (await open.net.udpBind(APP, { port: 0, scope: 'local' })).send(datagram({ address: '93.184.216.34', port: OWN_PORT }))).toEqual({ sent: true })
  })

  it('reads the held ports live: a port held after the socket was bound is dropped from then on', async () => {
    const held = new Set<number>()
    const send = vi.fn(async () => ({ sent: true as const }))
    const broker = await brokerWith({ bind: async () => okUdpSocket({ send }), ownLoopbackPort: (port) => held.has(port) })
    const socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })

    expect(await socket.send(datagram({ port: OWN_PORT }))).toEqual({ sent: true })
    expect(send).toHaveBeenCalledTimes(1)
    held.add(OWN_PORT)
    expect(await socket.send(datagram({ port: OWN_PORT }))).toEqual({ sent: true })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('refuses to bind a port that is held for another principal, and binds the port it is asked for when the check says it is its own', async () => {
    const bind = vi.fn(async () => okUdpSocket())
    const broker = await brokerWith({ bind, ownLoopbackPort: (port, caller) => port === OWN_PORT && caller !== APP })
    expect((await broker.net.udpBind(APP, { port: OWN_PORT, scope: 'local' })).localPort).toEqual(expect.any(Number))
    bind.mockClear()
    const refusing = await brokerWith({ bind, ownLoopbackPort })
    expect((await rejection(refusing.net.udpBind(APP, { port: OWN_PORT, scope: 'local' }))).code).toBe('limit')
    expect(bind).not.toHaveBeenCalled()
    await refusing.net.udpBind(APP, { port: OTHER_PORT, scope: 'local' })
    expect(bind).toHaveBeenCalledTimes(1)
  })

  it('refuses a held port as a port in use, with the platform code of one, and a port the grant does not cover as denied', async () => {
    const refusing = await brokerWith({ bind: async () => okUdpSocket(), ownLoopbackPort })
    const outside = await rejection(refusing.net.udpBind(APP, { port: 19_000, scope: 'local' }))
    const held = await rejection(refusing.net.udpBind(APP, { port: OWN_PORT, scope: 'local' }))
    expect(outside.code).toBe('denied')
    expect(held).toMatchObject({ code: 'limit', message: 'no free port in the granted range', platformCode: 'EADDRINUSE' })
  })

  it('closes a socket that landed on a port when the check of that port fails, and tells the caller the failure', async () => {
    const destroy = vi.fn()
    const failing = await brokerWith({ bind: async () => okUdpSocket({ destroy }), ownLoopbackPort: () => { throw new Error('the check failed') } })
    await expect(failing.net.udpBind(APP, { port: 0, scope: 'local' })).rejects.toThrow('the check failed')
    expect(destroy).toHaveBeenCalledTimes(1)
  })
})
