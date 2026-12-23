import { describe, expect, it, vi } from 'vitest'
import { rejection } from '../handles/tests/handles.test-helpers.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'
import { createBroker } from '../index.js'
import type { Broker, CreateBrokerOptions } from '../broker-contracts.js'
import type { LookupAddress } from '../../contracts/index.js'

// `orivon.net.localAddresses`: told only to an origin that holds
// udp.bind.network, and never where a network bind is refused.

const DECLARED = { net: { udp: { bind: { local: ['6881-6889'], network: ['6881-6889'] }, send: ['*:*'] } } }
const HERE: readonly LookupAddress[] = [{ address: '192.168.1.20', family: 'IPv4' }]
const ROUTE = { provider: {} } as unknown as ReturnType<NonNullable<CreateBrokerOptions['routeFor']>>

async function granted (overrides: Partial<CreateBrokerOptions> = {}): Promise<Broker> {
  const broker = createBroker(baseDeps({ localAddresses: () => HERE, ...overrides }))
  broker.registerApp(APP, manifestWith(DECLARED))
  await broker.grant(APP, 'udp.bind.network', ['6881-6889'])
  return broker
}

describe('net.localAddresses', () => {
  it('answers an origin that holds udp.bind.network', async () => {
    const broker = await granted()
    await expect(broker.net.localAddresses(APP)).resolves.toEqual(HERE)
  })

  it('is denied without any grant, and the computer is not read', async () => {
    const read = vi.fn(() => HERE)
    const broker = createBroker(baseDeps({ localAddresses: read }))
    broker.registerApp(APP, manifestWith(DECLARED))

    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
    expect(read).not.toHaveBeenCalled()
  })

  it('is denied to an origin that holds only udp.bind.local and udp.send', async () => {
    const broker = createBroker(baseDeps({ localAddresses: () => HERE }))
    broker.registerApp(APP, manifestWith(DECLARED))
    await broker.grant(APP, 'udp.bind.local', ['6881-6889'])
    await broker.grant(APP, 'udp.send', ['*:*'])

    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
  })

  it('is denied while a route applies to the origin, and the computer is not read', async () => {
    const read = vi.fn(() => HERE)
    const broker = await granted({ localAddresses: read, routeFor: () => ROUTE })

    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
    expect(read).not.toHaveBeenCalled()
  })

  it('is denied when a route comes into force during the call', async () => {
    let route: typeof ROUTE
    const broker = await granted({
      routeFor: () => route,
      proxyConfigured: async () => { route = ROUTE; return false }
    })

    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
  })

  it('is denied while a tab sends this origin through a tunnel, and the computer is not read', async () => {
    const read = vi.fn(() => HERE)
    const broker = await granted({ localAddresses: read, tunnelledByTab: (origin) => origin === APP })

    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
    expect(read).not.toHaveBeenCalled()
  })

  it('is denied when a tab takes a tunnel during the call', async () => {
    let tunnelled = false
    const broker = await granted({
      tunnelledByTab: () => tunnelled,
      proxyConfigured: async () => { tunnelled = true; return false }
    })
    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
  })

  it('is denied once the grant is revoked', async () => {
    const broker = createBroker(baseDeps({ localAddresses: () => HERE }))
    broker.registerApp(APP, manifestWith(DECLARED))
    const grant = await broker.grant(APP, 'udp.bind.network', ['6881-6889'])
    await expect(broker.net.localAddresses(APP)).resolves.toEqual(HERE)
    await broker.revoke(APP, grant.id)
    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
  })

  it('is denied behind a system proxy', async () => {
    const broker = await granted({ proxyConfigured: async () => true })
    expect((await rejection(broker.net.localAddresses(APP))).code).toBe('denied')
  })
})
