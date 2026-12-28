// A connection leaves from the port its caller chose (`OutgoingPort`, contracts/net-options.ts), which no grant decides: the dial is told the port, and
// the port is the caller's until that connection ends. What the system then answers is ../adapters/tests/socket-options.test.ts's.

import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../index.js'
import { APP, baseDeps, manifestWith, okSocket } from './index.test-helpers.js'
import type { Dial } from '../broker-contracts.js'

const INTEGRATION = 'integration:https://pack.example#node'
const TARGET = { host: '93.184.216.34', port: 443 }

async function brokerWith (dial: Dial, holders: readonly string[] = [APP]) {
  const broker = createBroker(baseDeps({ dial }))
  for (const holder of holders) {
    if (holder === APP) broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['93.184.216.34:443'] } } }))
    await broker.grant(holder, 'tcp.connect', ['93.184.216.34:443'])
  }
  return broker
}

describe('net.connect from a local port the caller names', () => {
  it.each([['a site', APP], ['an integration', INTEGRATION]])('dials from it for %s, with no grant for the port', async (_who, holder) => {
    const dial = vi.fn<Dial>(async () => okSocket({ localPort: 50_000 }))
    const broker = await brokerWith(dial, [holder])
    const socket = await broker.net.connect(holder, { ...TARGET, localPort: 50_000 })
    expect(dial).toHaveBeenCalledTimes(1)
    expect(dial.mock.calls[0]?.[3]).toBe(50_000)
    expect(socket.localPort).toBe(50_000)
  })

  it.each([0, 80, 1023, 65_536, 1.5, Number.NaN])('is invalid for a port that is no whole number from 1024 to 65535 (%s)', async (localPort) => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial)
    await expect(broker.net.connect(APP, { ...TARGET, localPort })).rejects.toMatchObject({ code: 'invalid' })
    expect(dial).not.toHaveBeenCalled()
  })

  it('dials with the addresses, the port and the signal only when the caller names no local port', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial)
    await broker.net.connect(APP, TARGET)
    expect(dial.mock.calls[0]).toHaveLength(3)
  })

  it('is in use for another holder while a connection leaves from it, and free again once that connection ends', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial, [APP, INTEGRATION])
    const first = await broker.net.connect(APP, { ...TARGET, localPort: 50_000 })
    await expect(broker.net.connect(INTEGRATION, { ...TARGET, localPort: 50_000 })).rejects.toMatchObject({ code: 'limit', platformCode: 'EADDRINUSE' })
    expect(dial).toHaveBeenCalledTimes(1)
    await first.close()
    await expect(broker.net.connect(INTEGRATION, { ...TARGET, localPort: 50_000 })).resolves.toBeDefined()
    expect(dial).toHaveBeenCalledTimes(2)
  })

  it('lets go of the port when the dial fails', async () => {
    let fail = true
    const dial = vi.fn<Dial>(async () => {
      if (fail) throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
      return okSocket()
    })
    const broker = await brokerWith(dial, [APP, INTEGRATION])
    await expect(broker.net.connect(APP, { ...TARGET, localPort: 50_000 })).rejects.toBeDefined()
    fail = false
    await expect(broker.net.connect(INTEGRATION, { ...TARGET, localPort: 50_000 })).resolves.toBeDefined()
  })
})
