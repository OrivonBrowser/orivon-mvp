import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const ROOT = 'https://root.eth'
const AGENT = integrationPrincipal(SITE, 'agent') ?? ''
const CODE = 'TOKENS_0_1@tokens.eth'

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const metered = meteredModuleJson()
  metered.profiles = { LIGHT: ['spend'] }
  const registry = createStandardRegistry([metered as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use, grants, meter }
}

type Built = ReturnType<typeof build>

const allow = (budgets?: Record<string, number | typeof NO_DAILY_LIMIT>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code: CODE, groups: ['spend'], ...(budgets === undefined ? {} : { budgets }) }] })

const grantAgent = (built: Built, budgets?: Record<string, number | typeof NO_DAILY_LIMIT>): void => {
  built.use.grantPrincipal(AGENT, built.use.plan(SITE, [CODE]), allow(budgets), { askedAtInstall: true })
}

const spend = (use: Built['use'], amount: number, root?: string): void => { use.budgets.open(AGENT, CODE, 'spend', root).count(amount) }

function refusal (work: () => unknown): { code?: string, platformCode?: string } {
  try {
    work()
  } catch (error) {
    return error as { code?: string, platformCode?: string }
  }
  return {}
}

describe('a grant that says no limit', () => {
  it('is kept as no limit, never as the default or as a number', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    expect(built.use.granted(AGENT)[0]?.dailyBudget).toBe(NO_DAILY_LIMIT)
  })

  it('never refuses, however much the holder has spent today, and still counts every call', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    for (let call = 0; call < 5; call += 1) {
      expect(() => { spend(built.use, DEFAULT_DAILY_BUDGET) }).not.toThrow()
    }
    expect(built.meter.used(AGENT, CODE, 'spend')).toBe(5 * DEFAULT_DAILY_BUDGET)
    expect(built.meter.refused(AGENT, CODE, 'spend')).toBe(0)
    expect(built.use.budgets.holdings(AGENT)).toMatchObject([{ code: CODE, group: 'spend', budget: NO_DAILY_LIMIT, used: 5 * DEFAULT_DAILY_BUDGET, refused: 0 }])
  })

  it('is stated by the report as no limit, with the day\'s use beside it and that the person set it', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    spend(built.use, 1234)
    expect(built.use.budgets.readings()).toEqual([{ kind: 'integration', code: CODE, group: 'spend', used: 1234, budget: NO_DAILY_LIMIT, refused: 0, figure: 'set' }])
  })

  it('still caps a site that reaches the holder at half of the default when the site has no figure, and counts what it spends', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    spend(built.use, DEFAULT_DAILY_BUDGET / 2 - 1, ROOT)
    expect(() => { spend(built.use, 1, ROOT) }).not.toThrow()
    expect(refusal(() => built.use.budgets.open(AGENT, CODE, 'spend', ROOT))).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(built.meter.usedForRoot(AGENT, CODE, 'spend', ROOT)).toBe(DEFAULT_DAILY_BUDGET / 2)
    expect(() => built.use.budgets.open(AGENT, CODE, 'spend')).not.toThrow()
  })

  it('is what an integration that was given no figure has, and is never refused at the default a site is', () => {
    const built = build()
    grantAgent(built)
    spend(built.use, DEFAULT_DAILY_BUDGET)
    spend(built.use, DEFAULT_DAILY_BUDGET)
    expect(() => built.use.budgets.open(AGENT, CODE, 'spend')).not.toThrow()
    expect(built.use.granted(AGENT)[0]).not.toHaveProperty('dailyBudget')
  })

  it('stays when the group is granted again without a budget', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    grantAgent(built)
    expect(built.use.granted(AGENT)[0]?.dailyBudget).toBe(NO_DAILY_LIMIT)
  })

  it('is not a change the person made when it is what the question settled, and is one when the person sets it', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    expect(built.use.budgets.changes().find(({ kind }) => kind === 'integration')?.changes).toBe(0)
    expect(built.use.budgets.change(AGENT, CODE, 'spend', 5000)).toBe(true)
    expect(built.use.budgets.change(AGENT, CODE, 'spend', NO_DAILY_LIMIT)).toBe(true)
    expect(built.use.budgets.changes().find(({ kind }) => kind === 'integration')?.changes).toBe(2)
  })
})

describe('setting, clearing and setting again', () => {
  it('caps a holder that had no limit at the number, at once', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    spend(built.use, 900)
    expect(built.use.budgets.change(AGENT, CODE, 'spend', 1000)).toBe(true)
    expect(built.use.granted(AGENT)[0]?.dailyBudget).toBe(1000)
    expect(() => { spend(built.use, 100) }).not.toThrow()
    expect(refusal(() => built.use.budgets.open(AGENT, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('takes the cap off again, and the count of the day goes on from where it was', () => {
    const built = build()
    grantAgent(built, { spend: 1000 })
    spend(built.use, 1000)
    expect(refusal(() => built.use.budgets.open(AGENT, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
    expect(built.use.budgets.change(AGENT, CODE, 'spend', NO_DAILY_LIMIT)).toBe(true)
    expect(() => { spend(built.use, 50) }).not.toThrow()
    expect(built.meter.used(AGENT, CODE, 'spend')).toBe(1050)
    expect(built.use.budgets.change(AGENT, CODE, 'spend', 2000)).toBe(true)
    expect(built.use.budgets.holdings(AGENT)[0]).toMatchObject({ budget: 2000, used: 1050 })
  })

  it('reads the largest budget of the holder\'s grants of the group, and no limit is larger than any number', () => {
    const built = build()
    built.use.grantPrincipal(AGENT, built.use.plan(SITE, [CODE]), allow({ spend: 50_000 }), { askedAtInstall: true })
    built.grants.grant(AGENT, 'TOKENS_0_1_LIGHT@tokens.eth', ['spend'], { duration: 'remembered', budgets: { spend: NO_DAILY_LIMIT } })
    expect(built.use.budgets.holdings(AGENT)[0]?.budget).toBe(NO_DAILY_LIMIT)
    expect(built.use.budgets.readings()).toEqual([])
    spend(built.use, 1)
    expect(built.use.budgets.readings()[0]?.budget).toBe(NO_DAILY_LIMIT)
  })

  it.each(['unlimited', 'none', '', null, 0, -1, 2.5, Number.NaN, Number.POSITIVE_INFINITY, {}])('refuses %j as a budget and keeps the one held', (wrong) => {
    const built = build()
    grantAgent(built, { spend: 500 })
    expect(() => built.use.budgets.change(AGENT, CODE, 'spend', wrong as never)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(built.use.granted(AGENT)[0]?.dailyBudget).toBe(500)
  })

  it('takes a wrong setting in an answer for the default of the holder\'s kind: no figure for an integration, the browser\'s number for a site', () => {
    for (const wrong of ['unlimited', null, Number.POSITIVE_INFINITY, 0]) {
      const built = build()
      grantAgent(built, { spend: wrong as never })
      expect(built.use.granted(AGENT)[0], String(wrong)).not.toHaveProperty('dailyBudget')
      expect(built.use.budgets.holdings(AGENT)[0]?.budget, String(wrong)).toBe(NO_DAILY_LIMIT)
      built.use.grant(SITE, built.use.plan(SITE, [CODE]), allow({ spend: wrong as never }))
      expect(built.use.granted(SITE)[0]?.dailyBudget, String(wrong)).toBe(DEFAULT_DAILY_BUDGET)
    }
  })
})

describe('the calls under way', () => {
  const open = (built: Built, root?: string) => built.use.budgets.open(AGENT, CODE, 'spend', root)

  it('are held against the day\'s budget until they are counted, so no further call starts that the day has no room for', () => {
    const built = build()
    grantAgent(built, { spend: 1000 })
    const first = open(built)
    first.hold(600)
    const second = open(built)
    second.hold(600)
    expect(refusal(() => open(built))).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    second.release()
    expect(() => open(built)).not.toThrow()
    first.count(10)
    second.count(10)
    expect(built.meter.used(AGENT, CODE, 'spend')).toBe(20)
    expect(() => open(built)).not.toThrow()
  })

  it('count against the figure of the site they serve as well', () => {
    const built = build()
    grantAgent(built, { spend: NO_DAILY_LIMIT })
    open(built, ROOT).hold(DEFAULT_DAILY_BUDGET)
    expect(refusal(() => open(built, ROOT))).toMatchObject({ code: 'limit' })
    expect(() => open(built)).not.toThrow()
  })
})
