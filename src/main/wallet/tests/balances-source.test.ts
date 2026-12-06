import { describe, expect, it, vi } from 'vitest'
import { FIXTURE_NODE_ID, FIXTURE_NODE_IN_PLACE_OF, createFixtureNodeProvider } from '../../standards/fixture-node.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { BalanceDeps } from '../balances.js'

const taken = vi.hoisted(() => ({ deps: undefined as BalanceDeps | undefined }))
vi.mock('../balances.js', () => ({
  createWalletBalances: (deps: BalanceDeps) => {
    taken.deps = deps
    return {}
  }
}))

const { balancesOverStandards } = await import('../balances-source.js')

const CODE = 'ETH_NET_0_1'

const row = (id: string, extra: Partial<CodeProvider> = {}): CodeProvider => ({ id, name: `Node ${id}`, where: 'this computer', codes: [CODE], call: async () => null, ...extra })

/** The nodes the balance reader would ask for `CODE`, as `balancesOverStandards` gives them to the reader. */
function nodesOf (service: ReturnType<typeof createStandardsService>): ReadonlyArray<{ id: string, name: string }> {
  balancesOverStandards(service)
  return taken.deps?.nodesFor(CODE) ?? []
}

describe('the nodes the balance reader asks', () => {
  it('are the rows the router would ask for the code, in the person\'s order, when the build holds no stand-in for a node', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('first'))
    service.providers.add(row('second'))
    expect(nodesOf(service).map((node) => node.id)).toEqual(service.providers.providersFor(CODE).map((provider) => provider.id))
    expect(nodesOf(service)).toEqual([{ id: 'first', name: 'Node first' }, { id: 'second', name: 'Node second' }])
    service.providers.order(CODE, ['second', 'first'])
    expect(nodesOf(service).map((node) => node.id)).toEqual(['second', 'first'])
  })

  it('hold a test build\'s stand-in for a node at its turn, though no row names it', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('shipped'))
    service.providers.add(row('own'))
    const standIn = createFixtureNodeProvider({ [CODE]: { endpoint: 'http://127.0.0.1:1' } }, { now: Date.now, partiesOf: (context) => service.router.partiesOf(context), routedApp: () => false })
    service.providers.add(standIn, { inPlaceOf: FIXTURE_NODE_IN_PLACE_OF })
    expect(service.providers.providersFor(CODE).map((provider) => provider.id)).not.toContain(FIXTURE_NODE_ID)
    expect(nodesOf(service)).toEqual([{ id: FIXTURE_NODE_ID, name: 'Test node' }, { id: 'shipped', name: 'Node shipped' }, { id: 'own', name: 'Node own' }])
  })

  it('leave out a node that does not answer the code\'s reads, and one that answers other codes', () => {
    const service = createStandardsService({ now: Date.now })
    service.providers.add(row('reads'))
    service.providers.add(row('writes-only', { groups: { [CODE]: ['write'] } }))
    service.providers.add(row('elsewhere', { codes: ['GNOSIS_NET_0_1'] }))
    expect(nodesOf(service).map((node) => node.id)).toEqual(['reads'])
  })
})
