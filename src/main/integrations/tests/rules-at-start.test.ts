import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import type { GrantedUse } from '../../../integrations/grant-record.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import type { RuleRefusal } from '../rules-at-start.js'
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
  readonly run: () => readonly RuleRefusal[]
  /** The start with a registry that refuses every change, and the principals it refused starts of. */
  readonly runUnchangeable: () => readonly string[]
  /** A pass during the run whose change answers `not-saved` or makes the change, and the principals it ended the host of. */
  readonly runMidRun: (change: 'unsaved' | 'saved') => readonly string[]
}

const noters: Array<() => void> = []
afterEach(() => { for (const reset of noters.splice(0)) reset() })

function rig (declaration: Integration, uses: readonly GrantedUse[], revoking: 'takes' | 'throws' = 'takes'): Rig {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  expect(service.install(installed(declaration, 'ETH_PRICE_0_1')).ok).toBe(true)
  service.grants.put(grantFor(declaration, ORIGIN, { uses }))
  const revoked: string[] = []
  const logged: string[] = []
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  noters.push(() => { setProblemNoter(() => undefined) })
  const use = { revokePrincipal: (principal: string, code: string, group: string): boolean => { if (revoking === 'throws') throw new Error('the ledger refused'); revoked.push(`${principal} ${code} ${group}`); return true } }
  const run = (): readonly RuleRefusal[] =>
    recheckInstalledRules({ integrations: { entries: () => service.entries(), grants: service.grants, change: service.change, privateSession: false }, standards, use: use as never, refuseStarts: () => {}, log: (message) => logged.push(message) }).refusals
  const runUnchangeable = (): readonly string[] => {
    const refused: string[] = []
    recheckInstalledRules({ integrations: { entries: () => service.entries(), grants: service.grants, change: () => ({ ok: false, reason: 'unsupported' } as never), privateSession: false }, standards, use: use as never, refuseStarts: (principal) => refused.push(principal), log: (message) => logged.push(message) })
    return refused
  }
  const runMidRun = (change: 'unsaved' | 'saved'): readonly string[] => {
    const ended: string[] = []
    const edit = change === 'unsaved' ? () => ({ ok: false, reason: 'not-saved' } as never) : service.change
    recheckInstalledRules({ integrations: { entries: () => service.entries(), grants: service.grants, change: edit, privateSession: false }, standards, use: use as never, refuseStarts: () => {}, endHost: (principal) => ended.push(principal), leftAlone: new Set(), log: (message) => logged.push(message) })
    return ended
  }
  return { service, revoked, logged, noted, run, runUnchangeable, runMidRun }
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

  it('turns the row off when the broker could not save a group as taken, optional use or not, keeps the record listing it, and says so in the log and the report', () => {
    const made = rig(priceNode({ code: 'ETH_0_1', optional: true }), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }], 'throws')
    const found = made.run()
    expect(found).toHaveLength(1)
    expect(found[0]).toMatchObject({ code: 'ETH_0_1', revoked: [], turnedOff: true })
    expect(found[0]?.unrevoked).toEqual(expect.arrayContaining(ADDRESS_GROUPS))
    expect(rowOf(made.service)?.state).toBe('off')
    expect(made.service.grants.get(PRINCIPAL)?.uses).toEqual([{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }])
    expect(made.logged.join('\n')).toContain('was taken from')
    expect(made.noted[0]?.detail).toContain('taken for this run but not saved')
    expect(made.noted[0]?.detail).toContain('turned off')
  })

  it('refuses the starts of an integration whose row cannot be turned off when a group of it was not saved as taken, and not of one whose groups were all taken', () => {
    const held = rig(priceNode({ code: 'ETH_0_1', optional: true }), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }], 'throws')
    expect(held.runUnchangeable()).toEqual([PRINCIPAL])
    expect(rig(priceNode('ETH_0_1'), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }]).runUnchangeable()).toEqual([])
  })

  it('ends the host of an integration during the run only when a group of it could not be saved as taken and its row could not be turned off: the hold of the start keeps it from starting again', () => {
    const groups = [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }]
    expect(rig(priceNode('ETH_0_1'), groups, 'throws').runMidRun('unsaved')).toEqual([PRINCIPAL])
    // Every group was taken, so nothing holds the integration back from starting again without the use, as a start allows: its host is not ended.
    expect(rig(priceNode('ETH_0_1'), groups).runMidRun('unsaved')).toEqual([])
    expect(rig(priceNode('ETH_0_1'), groups, 'throws').runMidRun('saved')).toEqual([])
    // An optional use that is taken leaves the integration running without it.
    expect(rig(priceNode({ code: 'ETH_0_1', optional: true }), groups).runMidRun('unsaved')).toEqual([])
  })

  it('has no host to end at a start, whether or not its row could be turned off', () => {
    const ended: string[] = []
    const held = rig(priceNode('ETH_0_1'), [{ code: 'ETH_0_1', groups: ADDRESS_GROUPS }], 'throws')
    recheckInstalledRules({ integrations: { entries: () => held.service.entries(), grants: held.service.grants, change: () => ({ ok: false, reason: 'not-saved' } as never), privateSession: false }, standards, use: { revokePrincipal: () => { throw new Error('the ledger refused') } } as never, refuseStarts: () => {}, endHost: (principal) => ended.push(principal), log: () => {} })
    expect(ended).toEqual([])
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

  it('still never revokes a use of a code that is not defined, whatever else it provides', () => {
    const declaration = withUses(nodeDeclaration('price', ['ETH_PRICE_0_1', 'UNHEARD_0_1@bisq.eth']), { code: 'OTHER_0_1@bisq.eth', optional: true })
    const made = rig(declaration, [{ code: 'OTHER_0_1@bisq.eth', groups: ['read'] }])
    expect(made.run()).toEqual([])
    expect(made.revoked).toEqual([])
  })
})
