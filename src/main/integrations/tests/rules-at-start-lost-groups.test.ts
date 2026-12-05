// A start takes each group an installed integration's record lists and the ledger lacks out of the record: the ledger lost the daily limit the person set with the group, and a record that kept listing
// it would show the group on with no limit row. The entry then shows it off. Switching it on goes through the entry's own grant, which gives an integration's group the default of its kind, no limit, and the
// entry draws a daily-limit row for it at once; the person's limit is what a switch-on can never bring back.
import { afterEach, describe, expect, it } from 'vitest'
import { NO_DAILY_LIMIT, budgetOfGrant } from '../../../broker/grants/code-grant-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createInstallRunner } from '../install-runner.js'
import { plannedUses } from '../planned-uses.js'
import { recheckInstalledRules } from '../rules-at-start.js'
import { groupRowsOf, useGroupSettings } from '../use-groups.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  setProblemNoter(() => undefined)
})

const file = tradeFile()
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''
const declarationOf = (optional: boolean) => standardDeclaration(file, { uses: [{ code: 'LLM_0_1', why: 'To answer.', optional }] })
const declaration = declarationOf(true)

/** An integration installed with a metered group the person gave a limit of 100, and a ledger that lost the group: the state a quit inside the hold on the registry leaves. */
async function lostGroup (privateSession = false, optional = true) {
  const made = createRig({ site: { integrations: [declarationOf(optional)], files: { 'trade.json': file } } })
  rigs.push(made)
  expect(await createInstallRunner({ ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  expect(made.use.budgets.change(principal, 'LLM_0_1', 'respond', 100)).toBe(true)
  expect(made.integrations.grants.get(principal)?.uses).toEqual([{ code: 'LLM_0_1', groups: ['respond'] }])
  expect(made.use.revokePrincipal(principal, 'LLM_0_1', 'respond')).toBe(true)
  const lines: string[] = []
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return undefined })
  const rules = { integrations: { entries: made.integrations.entries, grants: made.integrations.grants, change: made.integrations.change, privateSession }, standards: { view: made.registry.view }, use: made.use, refuseStarts: () => {}, log: (line: string) => { lines.push(line) } }
  return { made, rules, lines, noted }
}

const rowOf = (made: Rig, declared = declaration) => {
  const standards = { view: made.registry.view }
  const record = made.integrations.grants.get(principal)
  return groupRowsOf(declared, plannedUses(declared, standards), record?.uses ?? [], false, standards.view).get('LLM_0_1')?.find((row) => row.id === 'respond')
}

describe('a start that finds the record listing a group the ledger lacks', () => {
  it('takes the group out of the record, so that the entry shows it off and never on with the limit gone', async () => {
    const { made, rules } = await lostGroup()
    expect(rowOf(made)?.on).toBe(true)
    recheckInstalledRules(rules)
    expect(made.integrations.grants.get(principal)?.uses).toEqual([{ code: 'LLM_0_1', groups: [] }])
    expect(rowOf(made)).toMatchObject({ on: false, switchable: true })
    expect(made.ledger.has(principal, 'LLM_0_1', 'respond')).toBe(false)
  })

  it('says in the log and the report that the group is off and its limit is gone', async () => {
    const { rules, lines, noted } = await lostGroup()
    recheckInstalledRules(rules)
    expect(lines.filter((line) => line.includes('daily limit'))).toEqual([expect.stringContaining('switched off')])
    expect(noted).toHaveLength(1)
    expect(noted[0]).toMatchObject({ code: 'listed-groups-not-held', detail: `principal ${principal}\nLLM_0_1 (1)` })
    expect(noted[0]?.summary).toContain('switched off')
  })

  it('leaves the record listing the group, and says so, when the record cannot be changed', async () => {
    const { made, rules, lines, noted } = await lostGroup()
    const refusing = { ...made.integrations.grants, put: () => { throw new Error('the disk refused') }, get: made.integrations.grants.get.bind(made.integrations.grants), stopped: made.integrations.grants.stopped.bind(made.integrations.grants) }
    recheckInstalledRules({ ...rules, integrations: { ...rules.integrations, grants: refusing as unknown as typeof made.integrations.grants } })
    expect(made.integrations.grants.get(principal)?.uses).toEqual([{ code: 'LLM_0_1', groups: ['respond'] }])
    expect(lines.filter((line) => line.includes('could not be changed'))).toHaveLength(1)
    expect(noted[0]?.summary).toContain('could not be changed')
  })

  it('gives the group the default of an integration, no limit, when the person switches it on: the limit they set is not brought back, and the entry draws a limit row for it', async () => {
    const { made, rules } = await lostGroup()
    recheckInstalledRules(rules)
    const standards = { view: made.registry.view }
    useGroupSettings(standards, () => ({ use: made.use })).apply({ principal, origin: ORIGIN, code: 'LLM_0_1', group: 'respond', on: true, uses: plannedUses(declaration, standards) })
    const row = made.ledger.granted(principal).find((each) => each.code === 'LLM_0_1' && each.group === 'respond')
    expect(row).toBeDefined()
    expect(row?.dailyBudget).toBeUndefined()
    expect(row === undefined ? undefined : budgetOfGrant(row)).toBe(NO_DAILY_LIMIT)
    expect(made.use.budgets.holdings(principal).find((held) => held.code === 'LLM_0_1' && held.group === 'respond')?.budget).toBe(NO_DAILY_LIMIT)
  })

  it('says in the report that a group the integration cannot do without has no switch, and is given again by removing the integration and adding it', async () => {
    const { rules, noted } = await lostGroup(false, false)
    recheckInstalledRules(rules)
    const summary = noted.find((problem) => problem.code === 'listed-groups-not-held')?.summary ?? ''
    expect(summary).toContain('switch one on again')
    expect(summary).toContain('has no switch, so remove the integration and add it again')
  })

  it('shows a group the integration cannot do without as a required label that is off, which no switch turns on: the entry never lists it on', async () => {
    const { made, rules } = await lostGroup(false, false)
    expect(rowOf(made, declarationOf(false))?.on).toBe(true)
    recheckInstalledRules(rules)
    expect(made.integrations.grants.get(principal)?.uses).toEqual([{ code: 'LLM_0_1', groups: [] }])
    expect(rowOf(made, declarationOf(false))).toMatchObject({ on: false, required: true, switchable: false })
  })
})
