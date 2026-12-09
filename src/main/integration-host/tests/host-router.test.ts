import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createRouterOfHost } from '../host-router.js'
import type { PortMapper } from '../../network/port-mapper.js'

const PRINCIPAL = 'integration:https://site.example#node' as Principal

/** A broker that holds a `tcp.router` grant over every port, and never changes it. */
const broker = (): Broker => ({
  app: { grants: async () => [{ capability: 'tcp.router', patterns: ['49152-65151'] }] },
  onGrantsChanged: () => () => {}
} as unknown as Broker)

const router = (extra: { readonly route?: 'nym' | 'socks5' | 'integration', readonly tunnel?: boolean, readonly makeMapper?: () => PortMapper } = {}) => createRouterOfHost({ principal: PRINCIPAL, broker, runs: () => true, log: () => {}, ...extra })

describe('the router of a host that follows a route or is a tunnel', () => {
  it('asks no router for a port when the instance runs on a route', async () => {
    const opened = router({ route: 'socks5' })
    await expect(opened.open(50_000)).resolves.toEqual({ state: 'off' })
    await opened.closeAll()
  })

  it('asks no router for a port when the integration is a tunnel', async () => {
    const opened = router({ tunnel: true })
    await expect(opened.open(50_000)).resolves.toEqual({ state: 'off' })
    await opened.closeAll()
  })

  it('asks the router when the host leaves by neither: the mapper it makes is told it follows no tunnel', async () => {
    const open = vi.fn(async (port: number) => ({ state: 'mapped' as const, port }))
    const mapper: PortMapper = { open, close: async () => {}, state: () => ({ state: 'off' }), onChange: () => () => {} }
    const asked = router({ makeMapper: () => mapper })
    await expect(asked.open(50_000)).resolves.toEqual({ state: 'mapped', port: 50_000 })
    expect(open).toHaveBeenCalledWith(50_000)
    await asked.closeAll()
  })
})
