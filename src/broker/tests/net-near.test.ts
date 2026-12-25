import { describe, expect, it, vi } from 'vitest'
import { createNearAddresses } from '../capabilities/net-near.js'
import { createBroker } from '../index.js'
import type { CreateBrokerOptions } from '../broker-contracts.js'
import { APP, baseDeps, manifestWith } from './index.test-helpers.js'

// The broker reads the computer's cards for every address it checks under a wildcard or a name (policy/connect-nearby.test.ts holds the rule).

const HELD = '2a00:1450:4001:82f::10'
const TABLE = { eth0: [{ address: HELD, family: 'IPv6', internal: false, mac: 'a4:00:11:22:33:44', netmask: 'ffff:ffff:ffff:ffff::' }] }

describe('net under a wildcard, and this computer\'s own network', () => {
  it('refuses a connection to a neighbour and opens one to an address elsewhere', async () => {
    const dial = vi.fn<CreateBrokerOptions['dial']>(async () => { throw new Error('dialled') })
    const broker = createBroker(baseDeps({ interfaces: () => TABLE, dial }))
    broker.registerApp(APP, manifestWith({ net: { tcp: { connect: ['*:*'] } } }))
    await broker.grant(APP, 'tcp.connect', ['*:*'])

    await expect(broker.net.connect(APP, { host: HELD, port: 80 })).rejects.toMatchObject({ code: 'denied' })
    await expect(broker.net.connect(APP, { host: '2a00:1450:4001:82f::99', port: 80 })).rejects.toMatchObject({ code: 'denied' })
    expect(dial).not.toHaveBeenCalled()
    await expect(broker.net.connect(APP, { host: '2606:4700::1111', port: 80 })).rejects.not.toMatchObject({ code: 'denied' })
    expect(dial).toHaveBeenCalledTimes(1)
  })

  it('reads the cards again once the clock was set back', () => {
    let now = 1_000_000
    let table: typeof TABLE | Record<string, never> = TABLE
    const near = createNearAddresses({ interfaces: () => table }, () => now)
    expect(near(HELD)).toBe(true)
    table = {}
    now -= 500_000
    expect(near(HELD)).toBe(false)
  })
})
