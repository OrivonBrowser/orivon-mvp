// An update that fails and is undone puts each group back with the daily limit its row held: a limit the person chose is never loosened, and a metered group whose
// limit cannot be read is not put back, which the refusal says.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import type { ItemAnswer } from '../install-prompt.js'
import { applyUpdate } from '../update-apply.js'
import type { ApplyDeps } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { ORIGIN, createRig, standardDeclaration, tradeFile } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const uses = [{ code: 'LLM_0_1', why: 'To answer.' }]
const file = tradeFile()
const files = { 'trade.json': file }
const principal = integrationPrincipal(ORIGIN, 'trade') ?? ''
const budgetOf = (use: ApplyDeps['use']): unknown => use.budgets.holdings(principal).find((held) => held.code === 'LLM_0_1' && held.group === 'respond')?.budget

async function setUp () {
  const made = createRig({ site: { integrations: [standardDeclaration(file, { uses })], files } })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  // The person chose a daily limit of 100 tokens for the group.
  expect(made.use.budgets.change(principal, 'LLM_0_1', 'respond', 100)).toBe(true)
  made.serve({ version: '1.0.1', integrations: [standardDeclaration(file, { uses, name: 'Trade, renamed' })], files })
  const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  const update = await planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
  const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
  return { made, update, deps: { ...deps, hosts, relaunch: vi.fn(async () => {}) } }
}

/** The ledger refuses the write of the update's answer after taking it, once: the undo that follows is the ledger's own again. */
const failingOnce = (use: ApplyDeps['use']): ApplyDeps['use'] => {
  let calls = 0
  return { ...use, grantPrincipal: (...args) => { use.grantPrincipal(...args); calls += 1; if (calls === 1) throw new Error('the disk refused') } }
}

/** As `failingOnce`, with the metered group taken from the ledger again once the write is made: a group the undo finds lacking, which it gives back only with a figure it can read. */
const failingOnceLosingTheGroup = (use: ApplyDeps['use']): ApplyDeps['use'] => {
  const failing = failingOnce(use)
  return { ...failing, grantPrincipal: (...args) => { try { failing.grantPrincipal(...args) } finally { use.revokePrincipal(args[0], 'LLM_0_1', 'respond') } } }
}

/** The answer of a person who presses Update on every row the question drew, with the metered group on and no limit written in it. */
const yes = (update: UpdatePlan): ReadonlyMap<string, ItemAnswer> => new Map(update.items.map((item) => [item.id, { id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })), uses: [{ code: 'LLM_0_1', groups: ['respond'] }] }]))

describe('an update that fails and is undone', () => {
  it('holds the limit the person chose for a metered group, as before the update', async () => {
    const { made, update, deps } = await setUp()
    expect(budgetOf(made.use)).toBe(100)
    expect(await applyUpdate({ ...deps, use: failingOnce(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.ledger.granted(principal).map((row) => `${row.code}.${row.group}`)).toEqual(['LLM_0_1.respond'])
    expect(budgetOf(made.use)).toBe(100)
  })

  it('does not put back a metered group whose limit cannot be read, and says which in the refusal', async () => {
    const { made, update, deps } = await setUp()
    const unreadable: ApplyDeps['use'] = { ...failingOnceLosingTheGroup(deps.use), budgets: { ...deps.use.budgets, holdings: () => { throw new Error('the ledger could not be read') } } }
    const result = await applyUpdate({ ...deps, use: unreadable }, update, yes(update), ORIGIN)
    expect(result).toMatchObject({ ok: false, refusal: { code: 'not-saved', words: expect.stringContaining('LLM_0_1.respond') } })
    expect(made.ledger.granted(principal)).toEqual([])
  })

  it('does not list a group it could not put back in the record it puts back, so the entry never shows it on', async () => {
    const { made, update, deps } = await setUp()
    const unreadable: ApplyDeps['use'] = { ...failingOnceLosingTheGroup(deps.use), budgets: { ...deps.use.budgets, holdings: () => { throw new Error('the ledger could not be read') } } }
    await applyUpdate({ ...deps, use: unreadable }, update, yes(update), ORIGIN)
    expect(made.integrations.grants.get(principal)?.uses.find((use) => use.code === 'LLM_0_1')?.groups).toEqual([])
  })
})
