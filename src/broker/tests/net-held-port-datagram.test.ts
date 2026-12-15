import { createSocket } from 'node:dgram'
import type { Socket } from 'node:dgram'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { bindUdp } from '../adapters/udp-adapter.js'
import { datagramTo } from './net-route.test-helpers.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import type { Broker } from '../broker-contracts.js'
import type { FailableUdpSocket } from '../handles/handle-contracts.js'

// A datagram to a held port, against the real UDP adapter (an IPv4 socket on every system): it is answered as a datagram to a closed port is on that address, whichever family the address is,
// because an empty datagram is sent from the same socket to the port the broker keeps closed, and nothing the page sent is ever delivered to the held port. Which answer a closed port gives
// depends on the computer (a send to `::1` from an IPv4 socket is refused on Linux), so the held answer is compared with the closed one measured on the same socket here.

const ROOM = '1024-65535'

function listening (): Promise<{ readonly socket: Socket, readonly port: number, readonly heard: () => number }> {
  return new Promise((resolve, reject) => {
    const socket = createSocket('udp4')
    let count = 0
    socket.on('message', () => { count += 1 })
    socket.once('error', reject)
    socket.bind(0, '127.0.0.1', () => { resolve({ socket, port: socket.address().port, heard: () => count }) })
  })
}

async function unusedUdpPort (): Promise<number> {
  const probe = await listening()
  await new Promise<void>((resolve) => { probe.socket.close(() => { resolve() }) })
  return probe.port
}

describe('a datagram to a held port, from the real UDP adapter', () => {
  let held: Awaited<ReturnType<typeof listening>>
  let kept: number
  let closed: number
  let broker: Broker
  let socket: FailableUdpSocket

  beforeAll(async () => {
    held = await listening()
    kept = await unusedUdpPort()
    closed = await unusedUdpPort()
    const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set([held.port]), nodes: () => new Set(), declared: () => [], routeFront: () => false, closed: () => kept })
    broker = createBroker(baseDeps({ bind: bindUdp, ownLoopbackPort, closedPort: { current: () => kept, taken: () => {} } }))
    const sends = [`127.0.0.1:${ROOM}`, `[::1]:${ROOM}`, `localhost:${ROOM}`]
    broker.registerApp(APP, manifestWith({ net: { udp: { bind: { local: [ROOM] }, send: sends } } }))
    await broker.grant(APP, 'udp.bind.local', [ROOM])
    await broker.grant(APP, 'udp.send', sends)
    socket = await broker.net.udpBind(APP, { port: 0, scope: 'local' })
  })

  afterAll(async () => {
    await socket.close()
    await new Promise<void>((resolve) => { held.socket.close(() => { resolve() }) })
  })

  it.each(['127.0.0.1', '::1', 'localhost'])('answers %s on a held port as it answers a closed port, and the held port hears nothing', async (address) => {
    const answerOfClosed = await socket.send(datagramTo(address, closed, [1, 2, 3]))
    const answerOfHeld = await socket.send(datagramTo(address, held.port, [1, 2, 3]))
    await new Promise((resolve) => { setTimeout(resolve, 100) })

    expect(answerOfHeld).toEqual(answerOfClosed)
    expect(held.heard()).toBe(0)
  })

  it('refuses an oversize datagram to a held port as one to a closed port is, and the held port hears nothing', async () => {
    const large = new Array<number>(70_000).fill(7)

    const answerOfClosed = await socket.send(datagramTo('127.0.0.1', closed, large))
    const answerOfHeld = await socket.send(datagramTo('127.0.0.1', held.port, large))

    expect(answerOfHeld).toEqual(answerOfClosed)
    expect(answerOfHeld).toEqual({ sent: false, code: 'invalid' })
    expect(held.heard()).toBe(0)
  })
})
