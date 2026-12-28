// An update that fails puts the standards back before it puts the code grants back: a put-back is judged against the standards the grants were given under, so a group
// the update's new module no longer meters keeps the figure its row held, and a group the new module meters is not left out for want of a figure it never had.
import { afterEach, describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { Principal } from '../../../broker/policy/principal.js'
import type { Integration } from '../../../contracts/index.js'
import { meteredModuleJson } from '../../../standards/tests/module-fixture.js'
import { conformanceStandIn } from '../../dev/dev-integration-calls.js'
import { OTHER_ORIGIN, grantFor, installed, nodeDeclaration } from './support.js'
import { withUses } from './plan-support.js'
import { buildInstallPlan } from '../install-plan.js'
import { createInstallRunner } from '../install-runner.js'
import type { ItemAnswer } from '../install-prompt.js'
import { recheckWhenStandardsChange } from '../rules-at-start.js'
import { applyUpdate } from '../update-apply.js'
import type { ApplyDeps } from '../update-apply.js'
import { installedOf, planUpdate } from '../update-plan.js'
import type { UpdatePlan } from '../update-plan.js'
import { ORIGIN, createRig, standardDeclaration } from './install-rig.js'
import type { Rig } from './install-rig.js'

const rigs: Rig[] = []
afterEach(() => { for (const made of rigs.splice(0)) made.dispose() })

const HOST = new URL(ORIGIN).hostname
const METERED = `SPEND_0_1@${HOST}`
const USER = `USER_0_1@${HOST}`
const user = integrationPrincipal(ORIGIN, 'user') ?? ''

/** The module the site defines: its `spend` group counts tokens, or, with `metered` false, nothing. */
function spendFile (metered: boolean, words = 'Spend tokens'): string {
  const module = meteredModuleJson()
  module.code = METERED
  module.groups.spend.words = words
  if (!metered) {
    delete module.groups.spend.meter
    delete module.functions.models.unmetered
  }
  return JSON.stringify(module)
}

/** A module of its own that uses nothing, the code `user` is. */
function userFile (): string {
  const module = meteredModuleJson()
  module.code = USER
  delete module.groups.spend.meter
  delete module.functions.models.unmetered
  return JSON.stringify(module)
}

const siteOf = (metered: boolean, words?: string): { integrations: Integration[], files: Record<string, string> } => {
  const spend = spendFile(metered, words)
  const mine = userFile()
  return {
    integrations: [
      standardDeclaration(spend, { id: 'spend', name: 'Spend', code: METERED, module: 'spend.json' }),
      standardDeclaration(mine, { id: 'user', name: 'User', code: USER, module: 'user.json', uses: [{ code: METERED, why: 'To spend.' }] })
    ],
    files: { 'spend.json': spend, 'user.json': mine }
  }
}

async function setUp (before: boolean, after: boolean) {
  const made = createRig({ site: siteOf(before) })
  rigs.push(made)
  const deps = { ...made.deps, skipRunnableGate: true, invokeFor: conformanceStandIn(made.registry.view) }
  expect(await createInstallRunner(deps).install({ hintedUrl: ORIGIN })).toMatchObject({ outcome: 'installed' })
  // The person chose a daily limit for the group, when the module counts it.
  if (before) expect(made.use.budgets.change(user, METERED, 'spend', 100)).toBe(true)
  made.serve({ version: '1.0.1', ...siteOf(after, 'Spend tokens, renamed') })
  const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
  if (!planned.ok) throw new Error(planned.refusal.words)
  const update = await planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
  const hosts = { sleep: vi.fn(async (_principal: Principal) => {}), end: vi.fn(async (_principal: Principal) => {}) }
  return { made, update, deps: { ...deps, hosts, relaunch: vi.fn(async () => {}) } }
}

/** The write of the answer for `user` fails once the ledger took it: the update is undone from there. */
const failingFor = (use: ApplyDeps['use'], principal: string): ApplyDeps['use'] => {
  let failed = false
  return {
    ...use,
    grantPrincipal: (...args) => {
      use.grantPrincipal(...args)
      if (args[0] === principal && !failed) {
        failed = true
        throw new Error('the disk refused')
      }
    }
  }
}

/** The answer of a person who presses Update on every row the question drew, with the group of `spend` on for `user`. */
const yes = (update: UpdatePlan): ReadonlyMap<string, ItemAnswer> => new Map(update.items.map((item) => [item.id, { id: item.id, grants: item.grants.map((grant) => ({ id: grant.id, risk: grant.risk, optional: grant.optional, on: true })), uses: item.principal === user ? [{ code: METERED, groups: ['spend'] }] : [] }]))

const budgetOf = (use: ApplyDeps['use']): unknown => use.budgets.holdings(user).find((held) => held.code === METERED && held.group === 'spend')?.budget

describe('an update that fails after the standards were replaced', () => {
  it('keeps the figure of a group the new module no longer counts', async () => {
    const { made, update, deps } = await setUp(true, false)
    expect(budgetOf(made.use)).toBe(100)
    expect(update.items).toHaveLength(2)
    expect(await applyUpdate({ ...deps, use: failingFor(deps.use, user) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(made.registry.view.meterOf(METERED, 'spend')).not.toBeNull()
    expect(made.ledger.granted(user).map((row) => `${row.code}.${row.group}`)).toEqual([`${METERED}.spend`])
    expect(budgetOf(made.use)).toBe(100)
  })

  it('does not leave out a group the new module counts, which no figure was ever held for', async () => {
    const { made, update, deps } = await setUp(false, true)
    const result = await applyUpdate({ ...deps, use: failingFor(deps.use, user) }, update, yes(update), ORIGIN)
    expect(result).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    expect(result.ok ? '' : result.refusal.words).not.toContain('could not be read')
    expect(made.registry.view.meterOf(METERED, 'spend')).toBeNull()
    expect(made.ledger.granted(user).map((row) => `${row.code}.${row.group}`)).toEqual([`${METERED}.spend`])
  })
})

describe('a website that was granted a code an update changes', () => {
  const SITE = 'https://shop.example'
  const rowsOfSite = (made: Rig): string[] => made.ledger.granted(SITE).map((row) => `${row.code}.${row.group} ${row.duration} ${String(row.dailyBudget)}`)

  it('holds its grant as it was once the update fails and is undone', async () => {
    const { made, update, deps } = await setUp(true, false)
    made.use.grant(SITE, made.use.plan(SITE, [METERED]), { decision: 'remembered', groups: [{ code: METERED, groups: ['spend'], budgets: { spend: 40 } }] })
    const held = rowsOfSite(made)
    expect(held).toHaveLength(1)
    expect(await applyUpdate({ ...deps, use: failingFor(deps.use, user) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false })
    expect(rowsOfSite(made)).toEqual(held)
  })
})

describe('an update that fails after the rules were held to the standards again', () => {
  const price = nodeDeclaration('price', ['ETH_PRICE_0_1'])
  const other = { ...withUses(price, { code: METERED, optional: true }), capabilities: {} }
  const otherPrincipal = integrationPrincipal(OTHER_ORIGIN, 'price') ?? ''

  /** The site gives the group of `spend` the meaning of signing for the person, which a node that answers others may not use, and `user` stops using it. */
  const signing = (): { integrations: Integration[], files: Record<string, string> } => {
    const module = meteredModuleJson()
    module.code = METERED
    module.groups.spend.section = 'account'
    for (const each of Object.values<{ effect: string }>(module.functions)) each.effect = 'account'
    const spend = JSON.stringify(module)
    const mine = userFile()
    return {
      integrations: [
        standardDeclaration(spend, { id: 'spend', name: 'Spend', code: METERED, module: 'spend.json' }),
        standardDeclaration(mine, { id: 'user', name: 'User', code: USER, module: 'user.json' })
      ],
      files: { 'spend.json': spend, 'user.json': mine }
    }
  }

  async function world () {
    const { made, deps } = await setUp(false, false)
    expect(made.integrations.install(installed(other, 'ETH_PRICE_0_1', OTHER_ORIGIN)).ok).toBe(true)
    made.integrations.grants.put(grantFor(other, OTHER_ORIGIN, { uses: [{ code: METERED, groups: ['spend'] }] }))
    made.ledger.grant(otherPrincipal, METERED, ['spend'], { duration: 'remembered', askedAtInstall: true })
    const waiting: Array<() => void> = []
    // The pass that judges for good runs from a timer in the browser, so it can run while the update waits for a file; here it runs when a step of the update says so.
    recheckWhenStandardsChange({
      integrations: { entries: made.integrations.entries, grants: made.integrations.grants, change: made.integrations.change, privateSession: false },
      standards: { view: made.registry.view },
      use: made.use,
      refuseStarts: () => {},
      endHost: () => {},
      notRegistered: new Set(),
      onChange: (listener) => made.registry.onChange(listener),
      later: (run) => { waiting.push(run) },
      whenFree: (run) => { made.registry.whenFree(run) },
      log: () => {}
    })
    made.serve({ version: '1.0.1', ...signing() })
    const planned = await buildInstallPlan(deps, { hintedUrl: ORIGIN })
    if (!planned.ok) throw new Error(planned.refusal.words)
    const update = await planUpdate(deps, installedOf(made.integrations.entries(), ORIGIN), planned.plan)
    const settle = (): void => { for (const run of waiting.splice(0)) run() }
    return { made, deps, update, settle }
  }

  it('gives another integration back the group the new definition took from it, which the pass that judges for good would have taken while the update waited', async () => {
    const { made, deps, update, settle } = await world()
    expect(made.ledger.has(otherPrincipal, METERED, 'spend')).toBe(true)
    const failing = (use: ApplyDeps['use']): ApplyDeps['use'] => {
      let failed = false
      return {
        ...use,
        grantPrincipal: (...args) => {
          use.grantPrincipal(...args)
          if (args[0] === user && !failed) {
            failed = true
            settle()
            throw new Error('the disk refused')
          }
        }
      }
    }
    expect(await applyUpdate({ ...deps, use: failing(deps.use) }, update, yes(update), ORIGIN)).toMatchObject({ ok: false, refusal: { code: 'not-saved' } })
    settle()
    expect(made.registry.view.meterOf(METERED, 'spend')).toBeNull()
    expect(made.ledger.has(otherPrincipal, METERED, 'spend')).toBe(true)
    expect(made.integrations.grants.get(otherPrincipal)?.uses).toEqual([{ code: METERED, groups: ['spend'] }])
    expect(made.integrations.entries().find((entry) => entry.principal === otherPrincipal)?.state).not.toBe('off')
  })

  it('takes the group for good once an update that gives it the new meaning is saved', async () => {
    const { made, deps, update, settle } = await world()
    expect(await applyUpdate(deps, update, yes(update), ORIGIN)).toMatchObject({ ok: true })
    settle()
    expect(made.ledger.has(otherPrincipal, METERED, 'spend')).toBe(false)
    expect(made.integrations.grants.get(otherPrincipal)?.uses).toEqual([{ code: METERED, groups: [] }])
  })
})
