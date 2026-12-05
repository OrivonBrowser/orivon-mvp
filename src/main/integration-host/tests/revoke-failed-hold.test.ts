// An integration whose refused use the broker threw on stays held for the run: the ledger deletes a group in memory before its save fails, so the group is taken for this run but not saved, the row
// is turned off, and switching it on again starts no host, with words that say the use is taken for this run and taken again at the next start, the same as when the row could not be turned off.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { setState } from '../../../integrations/registry-edit.js'
import type { LoaderStorage } from '../../../loader/index.js'
import { createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { withUses } from '../../integrations/tests/plan-support.js'
import { recheckInstalledRules } from '../../integrations/rules-at-start.js'
import { ORIGIN, grantFor, installed, nodeDeclaration } from '../../integrations/tests/support.js'
import { installedHostSpec } from '../installed-host-spec.js'
import { createRemovalHold, heldCondition } from '../removal-hold.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const BUNDLES = {} as unknown as LoaderStorage
const declaration = { ...withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), { code: 'ETH_0_1', optional: true }), entry: 'node.html', capabilities: {} }

/** A node that holds an address group a rule refuses it, and a start whose ledger deletes the group and then fails to save, as the real one does. */
function start () {
  const made = createRig()
  rigs.push(made)
  expect(made.integrations.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
  made.integrations.grants.put(grantFor(declaration, ORIGIN, { bundleHash: 'b'.repeat(64), uses: [{ code: 'ETH_0_1', groups: ['addresses'] }] }))
  made.ledger.grant(PRINCIPAL, 'ETH_0_1', ['addresses'], { duration: 'remembered', askedAtInstall: true })
  const hold = createRemovalHold()
  const specOf = hold.except((principal: string) => installedHostSpec(made.integrations, BUNDLES, principal, () => [], true))
  const use = { revokePrincipal: (principal: Principal, code: string, group: string): boolean => { made.ledger.revoke(principal, code, group); throw new Error('the ledger refused') } }
  const recheck = (): ReturnType<typeof recheckInstalledRules> =>
    recheckInstalledRules({ integrations: made.integrations, standards: { view: made.registry.view }, use: use as never, refuseStarts: hold.refuse, log: () => {} })
  /** The person switches the row on, as the integrations page does. */
  const switchOn = (): boolean => made.integrations.change((entries) => setState(entries, entries.find((entry) => entry.principal === PRINCIPAL)!, 'on')).ok
  const stateOfRow = (): string | undefined => made.integrations.entries().find((entry) => entry.principal === PRINCIPAL)?.state
  const reasonOfRow = (): string | undefined => {
    const condition = heldCondition(hold, () => undefined)(PRINCIPAL)
    return condition !== undefined && 'reason' in condition ? condition.reason : undefined
  }
  return { made, recheck, specOf, switchOn, stateOfRow, reasonOfRow }
}

describe('an integration whose refused use the broker threw on', () => {
  it('is turned off, and switching its row on starts no host, though the ledger took the group for this run', () => {
    const run = start()
    expect(run.specOf(PRINCIPAL), 'the premise: nothing but the start decides that no host runs').not.toBeNull()
    expect(run.made.ledger.has(PRINCIPAL, 'ETH_0_1', 'addresses')).toBe(true)
    expect(run.recheck().refusals[0]?.unrevoked).toContain('addresses')
    // The ledger deleted the group before its save failed: taken for this run, not saved, so the record keeps listing it for the next start.
    expect(run.made.ledger.has(PRINCIPAL, 'ETH_0_1', 'addresses')).toBe(false)
    expect(run.made.integrations.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ['addresses'] }])
    expect(run.reasonOfRow()).toContain('for this run but could not save that, so the next start takes it away again')
    expect(run.stateOfRow()).toBe('off')
    expect(run.switchOn()).toBe(true)
    expect(run.stateOfRow()).toBe('on')
    expect(run.specOf(PRINCIPAL)).toBeNull()
  })
})
