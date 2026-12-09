// A connection is dialled from a port of its caller's choosing only under a held `tcp.router` pattern that covers the port (`ConnectOptions.localPort`).
// Without one the caller is refused with the bare `denied` of every other refusal and nothing is dialled; with one the dial is told the port. A port the
// holder already dials from is `unavailable` until that connection ends.

import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../index.js'
import { APP, baseDeps, manifestWith, okSocket } from './index.test-helpers.js'
import type { Dial } from '../broker-contracts.js'

const TARGET = { host: '93.184.216.34', port: 443 }

async function brokerWith (dial: Dial, router: readonly string[] | undefined) {
  const broker = createBroker(baseDeps({ dial }))
  broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['93.184.216.34:443'], ...(router === undefined ? {} : { router }) } } }))
  await broker.grant(APP, 'tcp.connect', ['93.184.216.34:443'])
  if (router !== undefined) await broker.grant(APP, 'tcp.router', [...router])
  return broker
}

describe('net.connect from a local port the caller names', () => {
  it('dials from the port when a held tcp.router pattern covers it', async () => {
    const dial = vi.fn<Dial>(async () => okSocket({ localPort: 50_000 }))
    const broker = await brokerWith(dial, ['49152-65151'])
    const socket = await broker.net.connect(APP, { ...TARGET, localPort: 50_000 })
    expect(dial).toHaveBeenCalledTimes(1)
    expect(dial.mock.calls[0]?.[3]).toBe(50_000)
    expect(socket.localPort).toBe(50_000)
  })

  it.each([
    ['no tcp.router grant is held', undefined, 50_000],
    ['the port is outside the held patterns', ['49152-49200'], 50_000]
  ])('is denied, and dials nothing, when %s', async (_why, router, localPort) => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial, router)
    await expect(broker.net.connect(APP, { ...TARGET, localPort })).rejects.toMatchObject({ code: 'denied' })
    expect(dial).not.toHaveBeenCalled()
  })

  it.each([0, 80, 1023, 65_536, 1.5, Number.NaN])('is invalid for a port that is no whole number from 1024 to 65535 (%s)', async (localPort) => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial, ['49152-65151'])
    await expect(broker.net.connect(APP, { ...TARGET, localPort })).rejects.toMatchObject({ code: 'invalid' })
    expect(dial).not.toHaveBeenCalled()
  })

  it('dials with the addresses, the port and the signal only when the caller names no local port, whatever it holds', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial, ['49152-65151'])
    await broker.net.connect(APP, TARGET)
    expect(dial.mock.calls[0]).toHaveLength(3)
  })

  it('is unavailable while the holder already dials from that port, and free again once that connection ends', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWith(dial, ['49152-65151'])
    const first = await broker.net.connect(APP, { ...TARGET, localPort: 50_000 })
    await expect(broker.net.connect(APP, { ...TARGET, localPort: 50_000 })).rejects.toMatchObject({ code: 'unavailable' })
    expect(dial).toHaveBeenCalledTimes(1)
    await first.close()
    await Promise.resolve()
    await expect(broker.net.connect(APP, { ...TARGET, localPort: 50_000 })).resolves.toBeDefined()
    expect(dial).toHaveBeenCalledTimes(2)
  })

  it('lets go of the port when the dial fails', async () => {
    let fail = true
    const dial = vi.fn<Dial>(async () => {
      if (fail) throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' })
      return okSocket()
    })
    const broker = await brokerWith(dial, ['49152-65151'])
    await expect(broker.net.connect(APP, { ...TARGET, localPort: 50_000 })).rejects.toBeDefined()
    fail = false
    await expect(broker.net.connect(APP, { ...TARGET, localPort: 50_000 })).resolves.toBeDefined()
  })
})
