import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { GrantedUse } from '../../../integrations/grant-record.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { standardsWith, withUses } from './plan-support.js'
import { ORIGIN, grantFor, installed, nodeDeclaration, profile } from './support.js'

// A node that answers prices and holds the person's address groups: what an install of a version before the rule accepted.
const ADDRESS_GROUPS = ['addresses', 'sign', 'series', 'plan']
const standards = standardsWith()

interface Rig {
  readonly service: IntegrationsService
  readonly revoked: string[]
  readonly logged: string[]
  readonly noted: NewProblem[]
  readonly run: (privateSession?: boolean) => ReturnType<typeof recheckInstalledRules>
}

const noters: Array<() => void> = []
afterEach(() => { for (const reset of noters.splice(0)) reset() })

function rig (declaration: Integration, uses: readonly GrantedUse[]): Rig {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  expect(service.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
  service.grants.put(grantFor(declaration, ORIGIN, { uses }))
  const revoked: string[] = []
  const logged: string[] = []
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  noters.push(() => { setProblemNoter(() => undefined) })
  const use = { revokePrincipal: (principal: string, code: string, group: string): boolean => { revoked.push(`${principal} ${code} ${group}`); return true } }
  const run = (privateSession = false): ReturnType<typeof recheckInstalledRules> =>
    recheckInstalledRules({ integrations: { entries: () => service.entries(), grants: service.grants, change: service.change, privateSession }, standards, use: use as never, log: (message) => logged.push(message) })
  return { service, revoked, logged, noted, run }
}

const priceNode = (...uses: ReadonlyArray<string | { code: string, optional?: boolean }>): Integration => withUses(nodeDeclaration('price', ['ETH_PRICE_0_1']), ...uses)
const PRINCIPAL = integrationPrincipal(ORIGIN, 'price') ?? ''
const rowOf = (service: IntegrationsService): { readonly state: string } | undefined => service.entries().find((entry) => entry.principal === PRINCIPAL)

describe('an installed integration held to the rules of this version at start', () => {
  it('loses the groups of a use a later rule refuses, with its reason, and is turned off when the use is required: its row, record and data stay', () => {
    const made = rig(priceNode('ETH_0_1'), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(rowOf(made.service)?.state).toBe('on')
    const found = made.run()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ principal: PRINCIPAL, code: 'ETH_0_1', words: 'A rule of this version refuses ETH_0_1 to a network node.', turnedOff: true })
    expect([...made.revoked].sort()).toEqual(ADDRESS_GROUPS.map((group) => `${PRINCIPAL} ETH_0_1 ${group}`).sort())
    expect(made.logged.join('\n')).toContain('A rule of this version refuses ETH_0_1 to a network node.')
    // The row is kept, off, and the record of what was accepted is kept with the use switched off: nothing is removed.
    expect(rowOf(made.service)?.state).toBe('off')
    expect(made.service.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: [] }])
  })

  it('is told to a report in words that name no integration', () => {
    const made = rig(priceNode('ETH_0_1'), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    made.run()
    expect(made.noted).toHaveLength(1)
    expect(made.noted[0]?.area).toBe('integration')
    expect(made.noted[0]?.summary).toBe('A rule of this version took a permission from an integration you installed (network node).')
    expect(made.noted[0]?.summary).not.toContain('PRICE')
    expect(made.noted[0]?.detail).toContain('A rule of this version refuses ETH_0_1 to a network node.')
    // The groups the record held and the groups taken from the broker are both listed, so a report shows what was lost.
    expect(made.noted[0]?.detail).toContain('record held addresses, sign, series, plan')
    expect(made.noted[0]?.detail).toContain('taken from the broker addresses, sign, series, plan')
  })

  it('stays on when the use it lost was optional', () => {
    const made = rig(priceNode({ code: 'ETH_0_1', optional: true }), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(made.run()[0]?.turnedOff).toBe(false)
    expect(made.revoked).toHaveLength(ADDRESS_GROUPS.length)
    expect(rowOf(made.service)?.state).toBe('on')
  })

  it('keeps what the rules still allow: the plan group, and the reads', () => {
    const made = rig(priceNode('ETH_0_1_PLAN', 'ETH_NET_0_1_READONLY'), [{ code: 'ETH_0_1_PLAN', groups: ['plan'] }, { code: 'ETH_NET_0_1_READONLY', groups: ['read'] }])
    expect(made.run()).toEqual([])
    expect(made.revoked).toEqual([])
    expect(rowOf(made.service)?.state).toBe('on')
    expect(made.service.grants.get(PRINCIPAL)?.uses).toHaveLength(2)
  })

  it('never revokes a code the browser does not define at that start, and leaves the row on', () => {
    const made = rig(priceNode({ code: 'UNHEARD_0_1@bisq.eth', optional: true }), [{ code: 'UNHEARD_0_1@bisq.eth', groups: ['read'] }])
    expect(made.run()).toEqual([])
    expect(made.revoked).toEqual([])
    expect(rowOf(made.service)?.state).toBe('on')
    expect(made.service.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'UNHEARD_0_1@bisq.eth', groups: ['read'] }])
  })

  it('has what is refused to it held back for the run when a code it provides is not defined: taken from the broker, its record and row left as they are', () => {
    const declaration = withUses(nodeDeclaration('price', ['ETH_PRICE_0_1', 'UNHEARD_0_1@bisq.eth']), 'ETH_0_1')
    const made = rig(declaration, [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    const found = made.run()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ code: 'ETH_0_1', heldBack: true, turnedOff: false })
    expect([...made.revoked].sort()).toEqual(ADDRESS_GROUPS.map((group) => `${PRINCIPAL} ETH_0_1 ${group}`).sort())
    expect(made.logged.join('\n')).toContain('not defined')
    expect(made.service.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(rowOf(made.service)?.state).toBe('on')
  })

  it('still never revokes a use of a code that is not defined, whatever else it provides', () => {
    const declaration = withUses(nodeDeclaration('price', ['ETH_PRICE_0_1', 'UNHEARD_0_1@bisq.eth']), { code: 'OTHER_0_1@bisq.eth', optional: true })
    const made = rig(declaration, [{ code: 'OTHER_0_1@bisq.eth', groups: ['read'] }])
    expect(made.run()).toEqual([])
    expect(made.revoked).toEqual([])
  })

  it('judges nothing in a private window, which writes neither the record nor the broker\'s grants', () => {
    const made = rig(priceNode('ETH_0_1'), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(made.run(true)).toEqual([])
    expect(made.revoked).toEqual([])
  })
})
