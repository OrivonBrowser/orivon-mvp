// A wildcard grant reaches public addresses alone, so a name that only has addresses of this network is answered as
// a name that does not exist: no call tells the two apart.

import { describe, expect, it } from 'vitest'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { Broker } from '../broker-contracts.js'
import type { Datagram } from '../../contracts/index.js'
import { fail } from '../errors.js'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { createBroker } from '../index.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okUdpSocket } from './index.test-helpers.js'

const ADDRESSES: Readonly<Record<string, string>> = { 'inside.example.com': '192.168.1.1', 'public.example.com': '93.184.216.34' }
const PATTERNS = ['*:443']

const notFound = (host: string): Error => fail('unreachable', `could not resolve ${host}`, undefined, 'net::ERR_NAME_NOT_RESOLVED')

const answer = (host: string): string => {
  const address = ADDRESSES[host]
  if (address === undefined) throw notFound(host)
  return address
}

async function granted (overrides: Partial<CreateBrokerOptions> = {}, patterns: string[] = PATTERNS): Promise<Broker> {
  const broker = createBroker(baseDeps({
    resolve: async (host) => [answer(host)],
    resolveLookup: async (host) => [{ address: answer(host), family: 'IPv4' }],
    ...overrides
  }))
  const net = { tcp: { connect: patterns }, https: { connect: patterns }, udp: { send: ['*:*'], bind: { local: ['1024-65535'] } } }
  await broker.registerApp(APP, manifestWith({ net }))
  await broker.grant(APP, 'tcp.connect', patterns)
  await broker.grant(APP, 'https.connect', patterns)
  await broker.grant(APP, 'udp.send', ['*:*'])
  await broker.grant(APP, 'udp.bind.local', ['1024-65535'])
  return broker
}

const shape = async (call: Promise<unknown>, host: string): Promise<unknown> => {
  const error = await rejection(call)
  return [error.code, error.message.replace(host, 'HOST'), error.platformCode]
}

describe('a name with only addresses of this network', () => {
  it.each([
    ['net.lookup', async (broker: Broker, host: string) => await broker.net.lookup(APP, { hostname: host })],
    ['net.connect', async (broker: Broker, host: string) => await broker.net.connect(APP, { host, port: 443 })],
    ['net.connectSecure with an unbound handshake', async (broker: Broker, host: string) => await broker.net.connectSecure(APP, { host, port: 443, rejectUnauthorized: false })]
  ])('%s answers it as a missing name', async (_what, call) => {
    const broker = await granted()
    expect(await shape(call(broker, 'inside.example.com'), 'inside.example.com')).toEqual(await shape(call(broker, 'missing.example.com'), 'missing.example.com'))
  })

  it('a UDP send answers it as a missing name', async () => {
    const broker = await granted({ bind: async () => okUdpSocket() })
    const socket = await broker.net.udpBind(APP, { port: 0 })
    const send = async (address: string): Promise<unknown> => await (socket as unknown as { send: (d: Datagram) => Promise<unknown> }).send({ data: new Uint8Array(1), address, port: 443, family: 'IPv4' })
    expect(await send('inside.example.com')).toEqual(await send('missing.example.com'))
  })

  it('an address the app names itself is still refused as denied', async () => {
    const broker = await granted()
    expect((await rejection(broker.net.connect(APP, { host: '192.168.1.1', port: 443 }))).code).toBe('denied')
  })
})

describe('a secure connection bound by the name alone', () => {
  const refused = async (): Promise<never> => { throw Object.assign(new Error('refused'), { code: 'ECONNREFUSED' }) }

  it('still reaches a name that resolves to this network', async () => {
    const broker = await granted({ dialSecure: async () => okSecureSocket() })
    await expect(broker.net.connectSecure(APP, { host: 'inside.example.com', port: 443 })).resolves.toBeDefined()
  })

  it('answers a failed dial to this network as a missing name, and keeps the reason for a public one', async () => {
    const broker = await granted({ dialSecure: refused })
    const call = async (host: string): Promise<unknown> => await broker.net.connectSecure(APP, { host, port: 443 })
    expect(await shape(call('inside.example.com'), 'inside.example.com')).toEqual(await shape(call('missing.example.com'), 'missing.example.com'))
    expect((await rejection(broker.net.connectSecure(APP, { host: 'public.example.com', port: 443 }))).platformCode).toBe('ECONNREFUSED')
  })
})

describe('a name the resolver answers with no address', () => {
  it('a connection bound by the name answers it with the code of a missing name', async () => {
    const broker = await granted({ resolve: async () => [] }, ['gone.example.com:443'])
    expect(await shape(broker.net.connectSecure(APP, { host: 'gone.example.com', port: 443 }), 'gone.example.com')).toEqual(['unreachable', 'could not resolve HOST', 'net::ERR_NAME_NOT_RESOLVED'])
  })
})
