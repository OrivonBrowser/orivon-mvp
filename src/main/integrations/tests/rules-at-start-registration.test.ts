// A grant a rule refuses stays gone through registration: the broker keeps an integration's code grants in its own ledger, so the record of what was accepted
// is not what registration restores them from, and a record that could not be written changes nothing for the run.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { registerInstalledPrincipals } from '../principal-manifest.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { withUses } from './plan-support.js'
import { createRig } from './install-rig.js'
import type { Rig } from './install-rig.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const ADDRESS_GROUPS = ['addresses', 'sign', 'series', 'plan']
const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''

describe('a grant a rule refuses at start', () => {
  it('is not held after registration, though the record that listed it could not be written', async () => {
    const made = createRig()
    rigs.push(made)
    const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), 'ETH_0_1'), capabilities: {} }
    expect(made.integrations.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
    made.integrations.grants.put(grantFor(declaration, ORIGIN, { uses: [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }] }))
    made.ledger.grant(PRINCIPAL, 'ETH_0_1', ADDRESS_GROUPS, { duration: 'remembered', askedAtInstall: true })
    expect(ADDRESS_GROUPS.every((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(true)
    const logged: string[] = []
    const grants = { get: (principal: string) => made.integrations.grants.get(principal as never), put: () => { throw new Error('the disk refused') } }
    const found = recheckInstalledRules({
      integrations: { entries: () => made.integrations.entries(), grants: grants as never, change: made.integrations.change, privateSession: false },
      standards: { view: made.registry.view },
      use: made.use,
      log: (message) => logged.push(message)
    })
    expect(found).toHaveLength(1)
    await registerInstalledPrincipals({ integrations: made.integrations, broker: made.broker })
    expect(ADDRESS_GROUPS.some((group) => made.ledger.has(PRINCIPAL, 'ETH_0_1', group))).toBe(false)
    expect(logged.join('\n')).toContain('the next start takes the groups away again')
    // The record still lists them, so the next start takes them away again and the person's row is as it was.
    expect(made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
  })
})
