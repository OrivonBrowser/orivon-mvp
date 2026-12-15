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

// A holder of `tcp.router` can dial a held port from the port the broker keeps closed (it finds the port by its listen being refused as held). Where the system connects a dial from a port to
// the same port to itself (Linux does, for a port nothing listens on), the dial of the port kept closed connects, and it must read as the refusal of a closed port, never as something that took
// the port: a caller that could make the port move at will would exhaust the picks and give back the timing the port removes. On a system that refuses such a dial the same assertions hold.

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
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: [`127.0.0.1:${ROOM}`], router: [ROOM] } } }))
    await broker.grant(APP, 'tcp.connect', [`127.0.0.1:${ROOM}`])
    await broker.grant(APP, 'tcp.router', [ROOM])
  })

  afterAll(async () => {
    await new Promise<void>((resolve) => { held.close(() => { resolve() }) })
  })

  it('is refused as a closed port is, leaves the port kept closed where it is, and never reaches the held port', async () => {
    const answers = new Set<string>()
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const error = await rejection(broker.net.connect(APP, { host: '127.0.0.1', port: heldPort, localPort: kept }))
      answers.add(JSON.stringify([error.code, error.message, error.platformCode]))
    }

    expect([...answers]).toEqual([JSON.stringify(['unreachable', 'the network operation failed', 'ECONNREFUSED'])])
    expect(closedPort.current()).toBe(kept)
    expect(connections).toBe(0)
  })
})
