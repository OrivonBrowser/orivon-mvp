// net.resolve's control-channel wiring: routing and payload validation. The authorisation and the way the question
// leaves are ../../tests/net-resolve.test.ts's.

import { describe, expect, it } from 'vitest'
import { handleControlRequest } from '../ipc.js'
import type { BrokerCall } from './ipc.test-helpers.js'
import { APP, envelope, frameFor, stubBroker } from './ipc.test-helpers.js'

describe('net.resolve', () => {
  it('dispatches to broker.net.resolve with the sender-frame origin, the name and the type', async () => {
    const calls: BrokerCall[] = []
    const broker = stubBroker(calls, { resolve: async () => [] })
    const response = await handleControlRequest(broker, frameFor(APP), envelope('net.resolve', { hostname: 'example.net', type: 'MX', extra: 1 }))
    expect(response).toEqual({ id: 'req-1', ok: true, result: [] })
    expect(calls).toEqual([{ method: 'net.resolve', origin: APP, args: { hostname: 'example.net', type: 'MX' } }])
  })

  it.each([{}, { hostname: 'example.net' }, { hostname: 'example.net', type: {} }, { hostname: 4, type: 'A' }, null])('rejects %j without reaching the broker', async (payload) => {
    const calls: BrokerCall[] = []
    const response = await handleControlRequest(stubBroker(calls), frameFor(APP), envelope('net.resolve', payload))
    expect(response).toMatchObject({ ok: false, code: 'invalid' })
    expect(calls).toEqual([])
  })
})
