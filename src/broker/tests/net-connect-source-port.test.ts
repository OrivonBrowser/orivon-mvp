// An app's socket never chooses the port it connects from: `net.connect` reads a host, a port and a signal, and dials with those three
// alone. A field beyond them (the source port a WASI program binds before it connects) changes nothing about the dial.

import { describe, expect, it, vi } from 'vitest'
import type { ConnectOptions } from '../../contracts/index.js'
import { APP, brokerWithConnectGrant, okSocket } from './index.test-helpers.js'
import type { Dial } from '../broker-contracts.js'

const TARGET = { host: '93.184.216.34', port: 443 }

describe('net.connect and a source port named by the caller', () => {
  it.each([50_000, 0, 65_535])('dials with the addresses, the port and the signal only, whatever the caller names as its source port (%i)', async (localPort) => {
    const dial = vi.fn<Dial>(async () => okSocket({ localPort: 41_234 }))
    const broker = await brokerWithConnectGrant({ dial })
    const socket = await broker.net.connect(APP, { ...TARGET, localPort } as ConnectOptions)
    expect(dial).toHaveBeenCalledTimes(1)
    expect(dial.mock.calls[0]).toHaveLength(3)
    expect(dial.mock.calls[0]?.[3]).toBeUndefined()
    expect(socket.localPort).toBe(41_234)
  })

  it('dials with the same three arguments when the caller names no source port', async () => {
    const dial = vi.fn<Dial>(async () => okSocket())
    const broker = await brokerWithConnectGrant({ dial })
    await broker.net.connect(APP, TARGET)
    expect(dial.mock.calls[0]).toHaveLength(3)
  })
})
