import { createServer } from 'node:net'
import type { AddressInfo, Server } from 'node:net'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import { dialTcp } from '../adapters/node-adapters.js'
import { createClosedPort } from '../adapters/closed-port.js'
import { ownLoopbackPortCheck } from '../transport/own-loopback-ports.js'
import type { Broker } from '../broker-contracts.js'
import type { ClosedPort } from '../broker-options.js'

// A caller can find the port the broker keeps closed, by its listen being refused as held, and name it as the port its dial leaves from. Linux connects a dial from a port to the same port
// to itself where nothing listens, so such a dial would reach the port kept closed. It is refused before anything is dialled, as a port in use is, whichever port it is for: a held port and
// a closed one answer alike, and no caller makes the port move, which would exhaust the picks and give back the timing the port removes.

const ROOM = '1024-65535'

async function until<T> (read: () => T | undefined): Promise<T> {
  const deadline = Date.now() + 10_000
  for (;;) {
    const value = read()
    if (value !== undefined) return value
    if (Date.now() > deadline) throw new Error('timed out waiting for the port kept closed')
    await new Promise((resolve) => { setTimeout(resolve, 5) })
  }
}

describe('a dial of a held port from the port kept closed, through the real dial', () => {
  let held: Server
  let heldPort: number
  let closedPort: ClosedPort
  let kept: number
  let broker: Broker
  let connections = 0

  beforeAll(async () => {
    held = createServer((socket) => { connections += 1; socket.destroy() })
    await new Promise<void>((resolve) => { held.listen(0, '127.0.0.1', resolve) })
    heldPort = (held.address() as AddressInfo).port
    closedPort = createClosedPort((port) => port === heldPort)
    kept = await until(() => closedPort.current())
    const ownLoopbackPort = ownLoopbackPortCheck({ verifier: () => new Set([heldPort]), nodes: () => new Set(), declared: () => [], routeFront: () => false, closed: () => closedPort.current() })
    broker = createBroker(baseDeps({ dial: dialTcp, ownLoopbackPort, closedPort }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: [`127.0.0.1:${ROOM}`] } } }))
    await broker.grant(APP, 'tcp.connect', [`127.0.0.1:${ROOM}`])
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => { held.close(() => { resolve() }) })
  })

  it('is refused as a dial of a closed port from it is, leaves the port kept closed where it is, and never reaches the held port', async () => {
    const answers = new Set<string>()
    for (const port of [heldPort, kept, heldPort, kept]) {
      const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port, localPort: kept }))
      answers.add(JSON.stringify([error.code, error.message, error.platformCode]))
    }

    expect([...answers]).toEqual([JSON.stringify(['limit', 'the chosen port is in use', 'EADDRINUSE'])])
    expect(closedPort.current()).toBe(kept)
    expect(connections).toBe(0)
  })
})
