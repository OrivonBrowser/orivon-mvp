import { describe, expect, it, vi } from 'vitest'
import type { Broker } from '../../../broker/broker-contracts.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { createGrantsChangeEmitter } from '../../../broker/grants/grant-events.js'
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

// The broker tells a change of an integration's grants as the origin that offers it, so the host that listens for its own principal hears the change it is told: the emitter here is the broker's own.
describe('the router of a host follows the grants it holds', () => {
  const PORT = 50_000

  /** A host that holds `held` as its `tcp.router` patterns (none when `held` is empty), a mapper that records each close, and the emitter the broker tells changes by. */
  function hosted (held: { current: readonly string[] }) {
    const emitter = createGrantsChangeEmitter()
    const broker = (): Broker => ({
      app: { grants: async () => held.current.length === 0 ? [] : [{ capability: 'tcp.router', patterns: held.current }] },
      onGrantsChanged: emitter.onChange
    } as unknown as Broker)
    const close = vi.fn(async () => {})
    const mapper: PortMapper = { open: async (port) => ({ state: 'mapped' as const, port }), close, state: () => ({ state: 'mapped' as const, port: PORT }), onChange: () => () => {} }
    return { emitter, close, router: createRouterOfHost({ principal: PRINCIPAL, broker, runs: () => true, log: () => {}, makeMapper: () => mapper }) }
  }

  it('closes the port the grant stops covering, when the broker tells the change of its principal', async () => {
    const held = { current: ['49152-65151'] }
    const { emitter, close, router } = hosted(held)
    await router.open(PORT)

    held.current = []
    emitter.emit(PRINCIPAL)

    await vi.waitFor(() => { expect(close).toHaveBeenCalledTimes(1) })
    await router.closeAll()
  })

  it('keeps the port while the grant still covers it, and when another origin\'s grants change', async () => {
    const held = { current: ['49152-65151'] }
    const { emitter, close, router } = hosted(held)
    await router.open(PORT)

    emitter.emit(PRINCIPAL)
    held.current = []
    emitter.emit('https://another.example')
    await new Promise((resolve) => setTimeout(resolve, 20))

    expect(close).not.toHaveBeenCalled()
    await router.closeAll()
  })
})
