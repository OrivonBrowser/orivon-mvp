import { describe, expect, it } from 'vitest'
import type { StandardsService } from '../../standards/standards-service.js'
import { holdingsOverStandards } from '../holdings-source.js'

describe('the holdings reader over the standards', () => {
  it('labels an amount with the name the router\'s own walk gives the node, a test build\'s stand-in included, and its connection level', async () => {
    const standards = {
      providers: { walkFor: (code: string) => code === 'ETH_NET_0_1_READONLY' ? [{ id: 'stand-in', name: 'Fixture node' }] : [] },
      connectionLevels: { levelOf: () => ({ level: 2 }) }
    } as unknown as StandardsService
    const moneyFor = () => ({
      by: { id: 'x', name: 'Crypto' },
      holdings: async () => ({ ok: true, value: { holdings: [{ asset: 'ETH', units: 1n, proven: false }], reads: [{ code: 'ETH_NET_0_1_READONLY', provider: 'stand-in', proof: true, proven: false }] } })
    })
    const reader = holdingsOverStandards(standards, { moneyFor } as never)
    await reader.read({ accountKey: 'a', code: 'ETH_0_1', asset: 'ETH', indexes: [0], derive: async () => ({ path: 'm/0', address: 'a0' }) })
    expect(reader.peek({ accountKey: 'a', code: 'ETH_0_1', asset: 'ETH' }).balance).toMatchObject({ badge: { kind: 'node', name: 'Fixture node', level: 2 } })
  })
})
