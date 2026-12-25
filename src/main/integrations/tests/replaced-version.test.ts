import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { InstallPlan, PlanItem } from '../install-plan.js'
import { checksBeside } from '../replaced-version.js'
import { cryptoDeclaration } from '../../../integrations/tests/fixtures.js'

const OLD = 'https://old.example'
const declaration = cryptoDeclaration('coin', ['XMR_0_1'])
const row = { id: `${OLD}#coin`, origin: OLD, principal: `integration:${OLD}#coin`, type: 'crypto', key: 'XMR_0_1', state: 'on', builtIn: false, declaration, declarationHash: 'h' } as unknown as IntegrationEntry
const item = { id: 'https://new.example#coin', declaration } as unknown as PlanItem
const plan = { origin: 'https://new.example', package: { replaces: OLD } } as unknown as InstallPlan

const depsOf = (held: Awaited<ReturnType<NonNullable<Parameters<typeof checksBeside>[0]['addressesHeld']>>>) => ({
  integrations: { entries: () => [row], roomForRows: () => 0, roomForRecords: () => 0 },
  addressesHeld: async () => held
}) as unknown as Parameters<typeof checksBeside>[0]

describe('the checks of a version that takes the place of another', () => {
  it('hold a Crypto to the addresses the connected sites have, and leave the old version out of what clashes', async () => {
    const address = { site: 'https://dapp.example', publicKey: 'k', path: 'm/0', format: 'f', address: 'a' }
    const checks = await checksBeside(depsOf({ addresses: [address] } as never), plan, [item])
    if ('refusal' in checks) throw new Error('refused')
    expect(checks.integrations.entries()).toEqual([])
    expect((checks as unknown as { heldAddresses?: Map<string, (code: string) => unknown> }).heldAddresses?.get(item.id)?.('XMR_0_1')).toEqual([address])
  })

  it('refuse when an address cannot be compared', async () => {
    const checks = await checksBeside(depsOf({ addresses: [], unchecked: ['https://dapp.example'] } as never), plan, [item])
    expect('refusal' in checks).toBe(true)
  })

  it('change nothing for an install that takes no other\'s place', async () => {
    const deps = depsOf({ addresses: [] } as never)
    expect(await checksBeside(deps, { origin: plan.origin } as unknown as InstallPlan, [item])).toBe(deps)
  })
})
