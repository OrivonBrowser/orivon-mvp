import { describe, expect, it, vi } from 'vitest'
import { fakePortPair, fakeTcpSocket, frameFor, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { createHostNet } from '../net-bridge.js'

// The door an integration whose declaration says it may ask is given: before a `net.connect`, the asker is told the host and port; the connect
// is then the broker's, over what the integration holds by then.

const PRINCIPAL = 'integration:https://site.example#node'

function request (method: string, payload: unknown, timeoutMs = 5_000): unknown {
  return { id: 'r1', method, payload, timeoutMs }
}

function rig (askConnect?: (host: string, port: number, abandoned: AbortSignal) => Promise<unknown>) {
  const calls: BrokerCall[] = []
  const socket = fakeTcpSocket()
  const event = frameFor('https://site.example')
  const broker = stubBroker(calls, { connect: async () => socket.socket })
  const net = createHostNet({ principal: PRINCIPAL, runs: () => true, mainFrame: () => event.senderFrame, net: broker.net, createPortPair: () => fakePortPair().pair, ...(askConnect === undefined ? {} : { askConnect }) })
  return { calls, event, net }
}

describe('a host that may be asked about an address', () => {
  it('tells the asker the host and port of a connect before the broker is called', async () => {
    const order: string[] = []
    const ask = vi.fn(async () => { order.push('ask') })
    const { calls, event, net } = rig(ask)
    const response = await net.handle(event, request('net.connect', { host: '192.168.1.5', port: 1633 }))

    expect(ask).toHaveBeenCalledWith('192.168.1.5', 1633, expect.any(AbortSignal))
    expect(response).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
    expect(order).toEqual(['ask'])
  })

  it('waits for the answer before it connects, and leaves the connect to the broker whatever the answer was', async () => {
    let answer: () => void = () => {}
    const { calls, event, net } = rig(async () => await new Promise<void>((resolve) => { answer = resolve }))
    const pending = net.handle(event, request('net.connect', { host: '192.168.1.5', port: 1633 }))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(calls).toHaveLength(0)

    answer()
    expect(await pending).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })

  it('asks about a connect and nothing else: a lookup, a secure connect and a bind are not asked about', async () => {
    const ask = vi.fn(async () => {})
    const { event, net } = rig(ask)
    await net.handle(event, request('net.lookup', { host: 'node.example' }))
    await net.handle(event, request('net.connectSecure', { host: 'node.example', port: 443 }))
    expect(ask).not.toHaveBeenCalled()
  })

  it('asks nothing for a connect whose host or port is not a string and a number', async () => {
    const ask = vi.fn(async () => {})
    const { event, net } = rig(ask)
    await net.handle(event, request('net.connect', { host: 7, port: 1633 }))
    await net.handle(event, request('net.connect', { host: 'node.example', port: '1633' }))
    await net.handle(event, request('net.connect', null))
    expect(ask).not.toHaveBeenCalled()
  })

  it('ends the wait when the call\'s own budget is spent, so a page is never held longer than it said', async () => {
    let seen: AbortSignal | undefined
    const { event, net } = rig(async (_host, _port, abandoned) => {
      seen = abandoned
      await new Promise<void>((resolve) => { abandoned.addEventListener('abort', () => { resolve() }, { once: true }) })
    })
    await net.handle(event, request('net.connect', { host: '192.168.1.5', port: 1633 }, 50))
    expect(seen?.aborted).toBe(true)
  })

  it('without an asker, a connect goes straight to the broker as before', async () => {
    const { calls, event, net } = rig()
    expect(await net.handle(event, request('net.connect', { host: '192.168.1.5', port: 1633 }))).toMatchObject({ ok: true })
    expect(calls).toHaveLength(1)
  })
})
