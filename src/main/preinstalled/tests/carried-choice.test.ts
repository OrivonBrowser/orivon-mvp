// A build's update of a package it carries leaves off what the person turned off: over the real install runner, broker, grant store and bundle store, with no network.
import { afterEach, describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { BrokerUseMethods } from '../../../broker/use-contracts.js'
import type { Integration } from '../../../contracts/index.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { createTurns } from '../../integrations/turns.js'
import type { UpdatePlan } from '../../integrations/update-plan.js'
import { ORIGIN, createRig } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import { answeredFromRecord } from '../carried-answers.js'
import type { ListedSite } from '../listed.js'
import { startPreinstalls } from '../start.js'
import { listedFrom } from './site-fixture.js'

const rigs: Rig[] = []
const noted: NewProblem[] = []
afterEach(() => {
  for (const made of rigs.splice(0)) made.dispose()
  noted.length = 0
  setProblemNoter(() => undefined)
})
const rig = (...args: Parameters<typeof createRig>): Rig => { const made = createRig(...args); rigs.push(made); return made }

const helper = integrationPrincipal(ORIGIN, 'helper') ?? ''
type Use = readonly [code: string, optional: boolean]
const agent = (uses: readonly Use[]): Integration => ({ type: 'ai-agent', id: 'helper', name: 'Helper', entry: 'agent.html', panel: 'panel.html', uses: uses.map(([code, optional]) => ({ code, optional, why: 'Needed.' })) }) as unknown as Integration
const site = (uses: readonly Use[], version: string) => ({ integrations: [agent(uses)], files: { 'agent.html': '<!doctype html>', 'panel.html': '<!doctype html>' }, version })

async function build (uses: readonly Use[], version: string): Promise<ListedSite> {
  return { ...await listedFrom(rig({ site: site(uses, version) }), ['helper'], { ownWallet: true }), declarations: [agent(uses)], fromBuild: true as const }
}

async function firstStart (uses: readonly Use[]): Promise<Rig> {
  const made = rig()
  const results = await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [await build(uses, '1.0.0')], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]) })
  expect(results).toEqual([{ origin: ORIGIN, outcome: 'installed' }])
  return made
}

/** A start of the next build, with no network; true when the pinned files moved. */
async function laterStart (made: Rig, uses: readonly Use[]): Promise<boolean> {
  const listed = await build(uses, '1.1.0')
  setProblemNoter((problem) => { noted.push(problem) })
  for (const url of Object.keys(made.routes)) delete made.routes[url]
  const before = await made.bundles.pinnedHash(ORIGIN)
  await startPreinstalls({ install: made.deps, turns: createTurns(), userData: made.userData, privateSession: false, sites: [listed], testHosts: 'not-for-carried', packageOrigins: new Set([ORIGIN]), moves: { hosts: { sleep: async () => {}, end: async () => {} }, relaunch: async () => {} } })
  return await made.bundles.pinnedHash(ORIGIN) !== before
}

const record = (made: Rig): Record<string, readonly string[]> => Object.fromEntries((made.integrations.grants.get(helper)?.uses ?? []).filter((use) => use.groups.length > 0).map((use) => [use.code, use.groups]))
const ledger = (made: Rig, code: string): readonly string[] => made.use.grantedPrincipal(helper as never).filter((row) => row.code === code).map((row) => row.group)

/** The person switches the groups of `code` off, as the entry's switches do: the broker and the record both lose them. */
function turnOff (made: Rig, code: string, groups: readonly string[] = record(made)[code] ?? []): void {
  expect(groups.length).toBeGreaterThan(0)
  for (const group of groups) made.use.revokePrincipal(helper as never, code, group)
  const held = made.integrations.grants.get(helper)!
  made.integrations.grants.put({ ...held, uses: held.uses.map((use) => use.code === code ? { ...use, groups: use.groups.filter((group) => !groups.includes(group)) } : use) })
}

const kept = (): ReadonlyArray<readonly [string | undefined, string | undefined]> => noted.map((problem) => [problem.code, problem.detail])

describe('a build\'s update of a package whose use the person turned off', () => {
  const BASE: Use = ['LLM_0_1', false]

  it('keeps the held copy, with a note, when the use is required now', async () => {
    const made = await firstStart([BASE, ['WEB_FETCH_0_1', true]])
    turnOff(made, 'WEB_FETCH_0_1')
    expect(await laterStart(made, [BASE, ['WEB_FETCH_0_1', false]])).toBe(false)
    expect(record(made)).not.toHaveProperty('WEB_FETCH_0_1')
    expect(ledger(made, 'WEB_FETCH_0_1')).toEqual([])
    expect(kept()).toEqual([['carried-copy-kept', expect.stringContaining('WEB_FETCH_0_1')]])
  })

  it('keeps the held copy when a required use of the wallet would sign with what was left off', async () => {
    const made = await firstStart([BASE, ['NAMES_0_2', true]])
    expect(record(made)['NAMES_0_2'] ?? []).not.toContain('manage')
    expect(await laterStart(made, [BASE, ['NAMES_0_2', false]])).toBe(false)
    expect(record(made)['NAMES_0_2'] ?? []).not.toContain('manage')
    expect(ledger(made, 'NAMES_0_2')).not.toContain('manage')
    expect(kept()).toEqual([['carried-copy-kept', expect.stringContaining('NAMES_0_2')]])
  })

  it.each([['SWARM_0_3', 'SWARM_0_4'], ['IPFS_0_2', 'IPFS_0_3']])('moves, and leaves %s off under %s', async (was, now) => {
    const made = await firstStart([BASE, [was, true]])
    turnOff(made, was)
    expect(await laterStart(made, [BASE, [now, true]])).toBe(true)
    expect(record(made)).not.toHaveProperty(now)
    expect(ledger(made, now)).toEqual([])
    expect(kept()).toEqual([])
  })

  it('gives the newer code the groups the person kept on, and draws a use that is new', async () => {
    const made = await firstStart([BASE, ['IPFS_0_2', true]])
    const had = record(made)['IPFS_0_2']!
    expect(await laterStart(made, [BASE, ['IPFS_0_3', true], ['WEB_FETCH_0_1', true]])).toBe(true)
    expect(record(made)['IPFS_0_3']).toEqual(had.filter((group) => record(made)['IPFS_0_3']!.includes(group)))
    expect(record(made)['IPFS_0_3']!.length).toBeGreaterThan(0)
    expect(ledger(made, 'IPFS_0_3')).toEqual(record(made)['IPFS_0_3'])
    expect(record(made)['WEB_FETCH_0_1']).toEqual(['read'])
  })

  it('moves a required use whose newer code has a group the earlier one did not, which no person can have turned off', async () => {
    const made = await firstStart([BASE, ['SWARM_0_3', false]])
    const had = record(made)['SWARM_0_3']!
    expect(had).not.toContain('keep')
    expect(await laterStart(made, [BASE, ['SWARM_0_4', false]])).toBe(true)
    expect(record(made)['SWARM_0_4']).toEqual(expect.arrayContaining([...had]))
    expect(kept()).toEqual([])
  })

  it('leaves one group of an optional use off under the newer code, and the rest on', async () => {
    const made = await firstStart([BASE, ['IPFS_0_2', true]])
    turnOff(made, 'IPFS_0_2', ['preview'])
    expect(record(made)['IPFS_0_2']).toContain('read')
    expect(await laterStart(made, [BASE, ['IPFS_0_3', true]])).toBe(true)
    expect(record(made)['IPFS_0_3']).toContain('read')
    expect(record(made)['IPFS_0_3']).not.toContain('preview')
    expect(ledger(made, 'IPFS_0_3')).not.toContain('preview')
  })

  it('keeps the daily limit the person set, through the newer code', async () => {
    const made = await firstStart([['LLM_0_1', true]])
    const metered = made.use.grantedPrincipal(helper as never).find((row) => row.code === 'LLM_0_1')!
    made.use.revokePrincipal(helper as never, 'LLM_0_1', metered.group)
    made.use.restorePrincipal(helper as never, 'LLM_0_1', [metered.group], { [metered.group]: 77 })
    expect(await laterStart(made, [['LLM_0_1', false]])).toBe(true)
    expect(made.use.grantedPrincipal(helper as never).find((row) => row.group === metered.group)?.dailyBudget).toBe(77)
  })

  it('moves a use that becomes required while it is on', async () => {
    const made = await firstStart([BASE, ['WEB_FETCH_0_1', true]])
    expect(await laterStart(made, [BASE, ['WEB_FETCH_0_1', false]])).toBe(true)
    expect(record(made)['WEB_FETCH_0_1']).toEqual(['read'])
    expect(kept()).toEqual([])
  })
})

describe('the answer a build\'s update takes from the record', () => {
  const update = { items: [{ id: 'helper', principal: helper, installed: agent([['LLM_0_1', true]]) }] } as unknown as UpdatePlan
  const answers = new Map([['helper', { id: 'helper', grants: [], uses: [{ code: 'LLM_0_2', groups: ['respond'] }], budgets: [{ code: 'LLM_0_2', group: 'respond', dailyBudget: 1000 }] }]])
  const record = (): IntegrationGrant => ({ uses: [{ code: 'LLM_0_1', groups: ['respond'] }] }) as unknown as IntegrationGrant

  it('puts the daily limit the person set under an earlier version in place of the drawn one', () => {
    const limits = (() => [{ code: 'LLM_0_1', group: 'respond', dailyBudget: 77 }]) as unknown as BrokerUseMethods['grantedPrincipal']
    expect(answeredFromRecord(update, answers, record, { grantedPrincipal: limits }, rig().deps.standards).get('helper')?.budgets).toEqual([{ code: 'LLM_0_2', group: 'respond', dailyBudget: 77 }])
  })
})
