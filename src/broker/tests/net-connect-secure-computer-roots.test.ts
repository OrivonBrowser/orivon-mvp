// When the roots this computer's own store adds count for a `connectSecure`: for a peer on the internet, and never for an address of this computer or its network that only the name let the call reach.

import { describe, expect, it, vi } from 'vitest'
import { createBroker } from '../index.js'
import type { CreateBrokerOptions, SecureDialTarget } from '../broker-contracts.js'
import type { SecureConnectOptions } from '../../contracts/index.js'
import { APP, baseDeps, manifestWith, okSecureSocket } from './index.test-helpers.js'

const PUBLIC = '93.184.216.34'
const PUBLIC_V6 = '2606:2800:220:1:248:1893:25c8:1946'

/** The one dial of a call to `host`, whose name resolves to `answers`, under `patterns`. */
async function dialled (answers: readonly string[], options: Partial<SecureConnectOptions> = {}, patterns = ['*:443'], deps: Partial<CreateBrokerOptions> = {}): Promise<SecureDialTarget> {
  const dialSecure = vi.fn(async (_target: SecureDialTarget) => okSecureSocket())
  const broker = createBroker(baseDeps({ dialSecure, resolve: async () => answers, ...deps }))
  broker.registerApp(APP, manifestWith({ net: { https: { connect: patterns } } }))
  await broker.grant(APP, 'https.connect', patterns)
  await broker.net.connectSecure(APP, { host: 'api.example.com', port: 443, ...options })
  expect(dialSecure).toHaveBeenCalledTimes(1)
  return dialSecure.mock.calls[0]?.[0] as SecureDialTarget
}

describe('the roots only this computer trusts', () => {
  it('count for a name whose every answer is an address of the internet, and for such an address itself', async () => {
    expect((await dialled([PUBLIC, PUBLIC_V6])).computerRoots).toBe(true)
    expect((await dialled([], { host: PUBLIC })).computerRoots).toBe(true)
  })

  it.each(['10.0.0.5', '192.168.1.1', '127.0.0.1', '100.64.0.1', 'fd00::1', '169.254.169.254'])('never count for a name that leads to %s: a wide grant does not open an inner server only this computer trusts', async (inner) => {
    expect((await dialled([inner])).computerRoots).toBeUndefined()
    expect((await dialled([PUBLIC, inner])).computerRoots, 'one inner answer is enough').toBeUndefined()
  })

  it('never count for a public address of this computer\'s own network', async () => {
    const interfaces: CreateBrokerOptions['interfaces'] = () => ({ lan: [{ address: '2606:2800:220:1::5', netmask: 'ffff:ffff:ffff:ffff::', family: 'IPv6', mac: '', internal: false, cidr: '2606:2800:220:1::5/64', scopeid: 0 }] })
    expect((await dialled([PUBLIC_V6], {}, ['*:443'], { interfaces })).computerRoots).toBeUndefined()
  })

  it('never count for an inner address the grant itself names: it is held to what it was', async () => {
    expect((await dialled([], { host: '10.0.0.5' }, ['10.0.0.5:443'])).computerRoots).toBeUndefined()
  })

  it('never stand beside a dial held to the runtime\'s own roots', async () => {
    const held = await dialled(['10.0.0.5'], { pfx: new Uint8Array([1]) }, ['api.example.com:443'])
    expect(held).toMatchObject({ runtimeRootsOnly: true })
    expect(held.computerRoots).toBeUndefined()
  })
})
