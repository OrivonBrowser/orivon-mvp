import { describe, expect, it } from 'vitest'
import { fakePortPair, fakeTcpSocket, frameFor, stubBroker } from '../../../broker/transport/tests/ipc.test-helpers.js'
import type { BrokerCall } from '../../../broker/transport/tests/ipc.test-helpers.js'
import { netForHost, refusedNet } from '../install-check-net.js'
import { createHostNet } from '../net-bridge.js'

const PRINCIPAL = 'integration:https://site.example#node'
const OPENS = [
  ['net.connect', { host: 'esplora.example', port: 443 }],
  ['net.connectSecure', { host: 'esplora.example', port: 443 }],
  ['net.lookup', { hostname: 'esplora.example' }],
  ['net.listen', { scope: 'local', port: 30000 }],
  ['net.listenSecure', { port: 8443, key: 'K', cert: 'C' }],
  ['net.udpBind', { scope: 'local', port: 30000 }]
] as const

function request (method: string, payload: unknown): unknown {
  return { id: method, method, payload, timeoutMs: 5_000 }
}

/** The grants an earlier install's failed take-back left answer every one of these, so only the net a host is given can stand between its page and the network. */
function grantedBroker (calls: BrokerCall[]): ReturnType<typeof stubBroker> {
  const socket = fakeTcpSocket()
  return stubBroker(calls, { connect: async () => socket.socket, connectSecure: async () => socket.socket as never, lookup: async () => [{ address: '93.184.216.34', family: 'IPv4' }] })
}

describe('the net a host is answered by', () => {
  it('is the broker\'s for an installed integration and an on-the-fly one, and the refusing one for a host an install is testing', () => {
    const live = grantedBroker([]).net
    expect(netForHost('installed', live)).toBe(live)
    expect(netForHost('on-the-fly', live)).toBe(live)
    expect(netForHost('install-check', live)).toBe(refusedNet)
  })
})

describe('a host an install is testing, for a principal the broker still holds grants for', () => {
  it('is refused every call that opens a socket or asks the network a question, and the broker is asked none of them', async () => {
    const calls: BrokerCall[] = []
    const broker = grantedBroker(calls)
    const event = frameFor('https://site.example')
    const net = createHostNet({ principal: PRINCIPAL, mainFrame: () => event.senderFrame, net: netForHost('install-check', broker.net), runs: () => true, createPortPair: () => fakePortPair().pair })
    for (const [method, payload] of OPENS) {
      expect(await net.handle(event, request(method, payload)), method).toMatchObject({ ok: false, code: 'denied' })
    }
    expect(calls).toEqual([])
  })

  it('is answered by those grants when it is the host of an installed integration, so the refusal above is the test host\'s own', async () => {
    const calls: BrokerCall[] = []
    const broker = grantedBroker(calls)
    const event = frameFor('https://site.example')
    const net = createHostNet({ principal: PRINCIPAL, mainFrame: () => event.senderFrame, net: netForHost('installed', broker.net), runs: () => true, createPortPair: () => fakePortPair().pair })
    expect(await net.handle(event, request('net.lookup', { hostname: 'esplora.example' }))).toMatchObject({ ok: true })
    expect(calls.length).toBeGreaterThan(0)
  })
})
