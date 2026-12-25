import { afterEach, describe, expect, it } from 'vitest'
import { upnpNat } from '@achingbrain/nat-port-mapper'
import { createPortMapper } from '../port-mapper.js'
import type { FoundRouter, PortMapper } from '../port-mapper.js'
import { startFakeRouter } from './fake-router.test-helpers.js'
import type { FakeRouter, FakeRouterOptions } from './fake-router.test-helpers.js'

// The request that closes a port on a UPnP router names the protocol and the external port of the mapping the router made.

const PORT = 51_234
const routers: FakeRouter[] = []
afterEach(async () => { await Promise.all(routers.splice(0).map(async (router) => { await router.close() })) })

async function mapperAt (options?: FakeRouterOptions): Promise<{ router: FakeRouter, mapper: PortMapper }> {
  const router = await startFakeRouter(options)
  routers.push(router)
  const gateway = await upnpNat().getGateway(router.descriptor)
  const found = async function * (): AsyncGenerator<FoundRouter> { yield { kind: 'upnp', gateway } }
  return { router, mapper: createPortMapper({ tunnel: () => false, isLan: () => true, localAddress: () => '192.168.1.17', routers: found }) }
}

const removals = (router: FakeRouter): unknown[] => router.actions.filter((entry) => entry.action === 'DeletePortMapping').map((entry) => entry.args)

describe('closing a port on a UPnP router', () => {
  it('asks for TCP and the port that was mapped, once', async () => {
    const { router, mapper } = await mapperAt()
    await mapper.open(PORT)
    await mapper.close()
    expect(removals(router)).toEqual([expect.objectContaining({ NewExternalPort: String(PORT), NewProtocol: 'TCP' })])
  })

  it('gives back the port the router chose when the one asked for was taken, never the one asked for', async () => {
    const { router, mapper } = await mapperAt({ reservedPort: PORT + 7 })
    expect(await mapper.open(PORT)).toEqual({ state: 'none' })
    expect(removals(router)).toEqual([expect.objectContaining({ NewExternalPort: String(PORT + 7), NewProtocol: 'TCP' })])
  })
})
