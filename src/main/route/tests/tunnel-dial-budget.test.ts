// One connection through a tunnel waits at several places, each inside the next: Nym's own start, the bridge's open, the loopback server, the SOCKS5 client over it, the broker's deadline and
// the preload's. Each must outlast the one it holds, or the connection is cut while a tunnel is still coming up, or the app is told "took too long" before the reason can be said.
import { describe, expect, it, vi } from 'vitest'
import { DIAL_TIMEOUT_MS } from '../../../broker/adapters/node-adapters.js'
import { DEFAULT_START_WAIT_MS } from '../../../packages/nym/integration/instances.js'
import { TUNNEL_LIMITS } from '../../integration-host/tunnel-bridge.js'
import { INTEGRATION_CONNECT_TIMEOUT_MS, INTEGRATION_DIAL_BUDGET_MS, INTEGRATION_SERVER_CONNECT_TIMEOUT_MS, createIntegrationTunnelProvider } from '../integration-tunnel-server.js'
import { TEST_TIMEOUT_MS as TUNNEL_TEST_TIMEOUT_MS } from '../route-domain.js'

vi.mock('electron', () => ({ ipcRenderer: { invoke: vi.fn() } }))
const { TIMEOUT_MS } = await import('../../../preload/surface/control-call.js')

describe('the dial budget of a connection through a tunnel', () => {
  it('is declared by the provider, and is longer than the direct dial\'s', () => {
    const provider = createIntegrationTunnelProvider({ endpoint: async () => { throw new Error('unused') } }, 'user')
    expect(provider.dialBudgetMs).toBe(INTEGRATION_DIAL_BUDGET_MS)
    expect(INTEGRATION_DIAL_BUDGET_MS).toBeGreaterThan(DIAL_TIMEOUT_MS)
  })

  it('covers a tunnel that comes up on its last attempt: each wait outlasts the one inside it, the preload\'s last', () => {
    const waits = [DEFAULT_START_WAIT_MS, TUNNEL_LIMITS.openTimeoutMs, INTEGRATION_SERVER_CONNECT_TIMEOUT_MS, INTEGRATION_CONNECT_TIMEOUT_MS, INTEGRATION_DIAL_BUDGET_MS, TIMEOUT_MS.net]
    expect(waits.every((wait, at) => at === 0 || wait > (waits[at - 1] ?? Infinity)), waits.join(' < ')).toBe(true)
  })

  it('is what a person\'s Test of a tunnel waits, so one that is still coming up is not said to have failed', () => {
    expect(TUNNEL_TEST_TIMEOUT_MS).toBeGreaterThanOrEqual(INTEGRATION_CONNECT_TIMEOUT_MS)
  })
})
