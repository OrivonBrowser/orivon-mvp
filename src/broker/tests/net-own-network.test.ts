// An integration's connection to an address of the person's own network, written out as that literal in its grant, leaves directly even with a route in force,
// as one to this machine does. Anything else keeps the route: a name, a wildcard, a public address, and every site.

import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith, okSecureSocket, okSocket } from './index.test-helpers.js'
import { recordedRoute } from './net-route.test-helpers.js'
import { createBroker } from '../index.js'
import { integrationPrincipal } from '../policy/principal.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import type { Pattern } from '../../contracts/index.js'

const MODEL = integrationPrincipal(APP, 'models') as string
const OWN = ['10.1.2.3', '172.16.0.9', '192.168.1.5', '169.254.10.1', 'fd12::5', 'fe80::1']

async function world (key: string, patterns: readonly Pattern[]) {
  const { route, connects } = recordedRoute({ connect: async () => { throw new Error('the route was asked') } })
  const direct = {
    dial: vi.fn<CreateBrokerOptions['dial']>(async () => okSocket()),
    dialSecure: vi.fn<CreateBrokerOptions['dialSecure']>(async () => okSecureSocket())
  }
  const broker = createBroker(baseDeps({ ...direct, routeFor: (asked) => asked === key ? route : undefined }))
  const capabilities = { net: { tcp: { connect: [...patterns] }, https: { connect: [...patterns] } } }
  if (key === APP) broker.registerApp(APP, manifestWith(capabilities))
  await broker.grant(key, 'tcp.connect', patterns)
  await broker.grant(key, 'https.connect', patterns)
  return { broker, direct, connects }
}

const pattern = (host: string): Pattern => `${host.includes(':') ? `[${host}]` : host}:11434`

describe("an integration's connection to an address of the person's own network, with a route in force", () => {
  it.each(OWN)('%s named by the grant is dialled directly, plain and TLS', async (host) => {
    const { broker, direct, connects } = await world(MODEL, [pattern(host)])

    const plain = await broker.net.connect(MODEL, { host, port: 11434 })
    const secure = await broker.net.connectSecure(MODEL, { host, port: 11434 })

    expect(direct.dial).toHaveBeenCalledTimes(1)
    expect(direct.dialSecure).toHaveBeenCalledTimes(1)
    expect(connects).toEqual([])
    await plain.close()
    await secure.close()
  })

  it('an address the grant covers only by a wildcard is not reached', async () => {
    const { broker, direct, connects } = await world(MODEL, ['*:*'])

    expect((await rejection(broker.net.connect(MODEL, { host: '192.168.1.5', port: 11434 }))).code).toBe('denied')
    expect((await rejection(broker.net.connectSecure(MODEL, { host: '192.168.1.5', port: 11434 }))).code).toBe('denied')
    expect(direct.dial).not.toHaveBeenCalled()
    expect(direct.dialSecure).not.toHaveBeenCalled()
    expect(connects).toEqual([])
  })

  it('a name goes through the route, whatever the grant also names', async () => {
    const { broker, direct, connects } = await world(MODEL, ['nas.example:11434', '192.168.1.5:11434'])

    await rejection(broker.net.connect(MODEL, { host: 'nas.example', port: 11434 }))

    expect(direct.dial).not.toHaveBeenCalled()
    expect(connects).toEqual([])
  })

  it('a public address goes through the route', async () => {
    const { broker, direct } = await world(MODEL, ['93.184.216.34:11434'])

    await rejection(broker.net.connect(MODEL, { host: '93.184.216.34', port: 11434 }))

    expect(direct.dial).not.toHaveBeenCalled()
  })

  it("a site's connection to the same literal keeps the site's route", async () => {
    const { broker, direct } = await world(APP, ['192.168.1.5:11434'])

    await rejection(broker.net.connect(APP, { host: '192.168.1.5', port: 11434 }))
    await rejection(broker.net.connectSecure(APP, { host: '192.168.1.5', port: 11434 }))

    expect(direct.dial).not.toHaveBeenCalled()
    expect(direct.dialSecure).not.toHaveBeenCalled()
  })
})
