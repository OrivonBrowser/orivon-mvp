// The resolver answers every site's `.eth` lookups, so it may never use the person's keys: whatever it knows it could put into an answer. It passes the install's checks of what an integration
// that answers others may reach, and two further rules that this build holds an answering integration to.
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../../contracts/index.js'
import { providesOf } from '../../../../integrations/dependency-graph.js'
import { checkDeclaration } from '../../../../main/integrations/install-plan.js'
import { egressKeys, unknownReach } from '../../../../main/integrations/install-refusals.js'
import type { Refusal } from '../../../../main/integrations/install-refusals.js'
import { plannedUses } from '../../../../main/integrations/planned-uses.js'
import type { PlannedUse, StandardsRead } from '../../../../main/integrations/planned-uses.js'
import { standardsWith } from '../../../../main/integrations/tests/plan-support.js'
import type { StandardRegistryView } from '../../../../standards/registry.js'
import { ENS_DECLARATION } from '../declaration.js'

const ORIGIN = 'https://ens.orivon.eth'
const standards: StandardsRead = standardsWith([])
const checks = (declaration: Integration): readonly string[] => checkDeclaration(declaration, { origin: ORIGIN, entries: [], standards, revocationFor: () => undefined }).map((refusal) => refusal.code)

/**
 * The rule that an integration that answers others, and declares no network of its own, gets no group of the `addresses` or `account` section: what a signature or the person's address
 * reveals would reach every site it answers later. A copy of the rule's logic over what the install reads (`PlannedUse`), so this file holds the resolver to it whether or not the build
 * under test has the rule.
 */
function standingKnowledge (declaration: Integration, uses: readonly PlannedUse[], view: Pick<StandardRegistryView, 'lookup' | 'groupsFor' | 'isBrowserOnly' | 'isCoreAnswered'>): readonly Refusal[] {
  const answersOthers = providesOf(declaration).some((code) => view.lookup(code) === null || view.groupsFor(code).some((group) => !view.isBrowserOnly(code, group) && !view.isCoreAnswered(code, group)))
  if (!answersOthers) return []
  return uses.flatMap((use): Refusal[] => {
    if (!use.defined) return [unknownReach(declaration.type, use.code)]
    const holdsAddress = use.official ? use.groups.some((group) => group.section === 'addresses') : view.lookup(use.code)?.kind === 'crypto'
    return holdsAddress || use.groups.some((group) => group.section === 'account') ? [egressKeys(declaration.type, use.code)] : []
  })
}

const withKeys = { ...ENS_DECLARATION, uses: [...(ENS_DECLARATION.uses ?? []), { code: 'ETH_0_1', optional: true, why: 'Signs.' }, { code: 'ETH_NET_0_1', optional: true, why: 'Sends.' }] } as Integration

describe('the .eth resolver', () => {
  it('answers sites and reads Ethereum, and uses nothing else', () => {
    expect(providesOf(ENS_DECLARATION)).toEqual(['NAMES_0_1', 'NAMES_0_2', 'NAMES_PAY_0_1', 'NAMES_OWNER_0_1'])
    expect(ENS_DECLARATION.uses?.map((use) => use.code)).toEqual(['ETH_NET_0_1_READONLY'])
  })

  it('passes the checks an install makes of a name resolver', () => {
    expect(checks(ENS_DECLARATION)).toEqual([])
  })

  it('reaches no key, no address and no signing, so a rule that refuses those to an integration that answers others has nothing to refuse', () => {
    const uses = plannedUses(ENS_DECLARATION, standards)
    expect(uses.map((use) => use.reachesKeys)).toEqual([false])
    expect(standingKnowledge(ENS_DECLARATION, uses, standards.view)).toEqual([])
  })

  it('would be refused by both rules with the signing and the broadcast it no longer holds', () => {
    expect(checks(withKeys)).toContain('sends-out')
    expect(standingKnowledge(withKeys, plannedUses(withKeys, standards), standards.view).map((refusal) => refusal.code)).toEqual(['egress-keys'])
  })
})
