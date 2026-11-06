import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { METER_LIMITS, type StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const OTHER = 'https://other.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const EXTENSION = extensionPrincipal('a'.repeat(32)) ?? ''
const CODE = 'TOKENS_0_1@tokens.eth'
const PROFILED = 'TOKENS_0_1_LIGHT@tokens.eth'
const BTC = 'BTC_NET_0_1'

function build () {
  let now = 1000
  const ledger = new MeterLedger({ now: () => now })
  const metered = meteredModuleJson()
  metered.profiles = { LIGHT: ['spend'] }
  const registry = createStandardRegistry([metered as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { ledger.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter: ledger })
  return { use, grants, ledger, advance: (ms: number) => { now += ms } }
}

const allow = (code: string, groups: string[], budgets?: Record<string, number>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code, groups, ...(budgets === undefined ? {} : { budgets }) }] })

function spent (use: ReturnType<typeof build>['use'], principal: string, code: string, group: string, amount: number): void {
  use.budgets.open(principal, code, group).count(amount)
}

function refusal (work: () => unknown): { code?: string, platformCode?: string } {
  try {
    work()
  } catch (error) {
    return error as { code?: string, platformCode?: string }
  }
  return {}
}

describe('the budget a grant of a metered group is given', () => {
  it('is the default for a site that answered Allow, and none for a group that is not metered', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE, BTC]), { decision: 'remembered', groups: [{ code: CODE, groups: ['spend'] }, { code: BTC, groups: ['read'] }] })
    const rows = Object.fromEntries(use.granted(SITE).map((row) => [row.code, row.dailyBudget]))
    expect(rows).toEqual({ [CODE]: DEFAULT_DAILY_BUDGET, [BTC]: undefined })
  })

  it('is the one the person set in the answer; one that is no budget is the default', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 12_345 }))
    expect(use.granted(SITE)[0]?.dailyBudget).toBe(12_345)
    for (const wrong of [0, -1, 2.5, MAX_DAILY_BUDGET + 1]) {
      use.revoke(OTHER, CODE)
      use.grant(OTHER, use.plan(OTHER, [CODE]), allow(CODE, ['spend'], { spend: wrong }))
      expect(use.granted(OTHER)[0]?.dailyBudget, String(wrong)).toBe(DEFAULT_DAILY_BUDGET)
    }
  })

  it('is the default for an integration granted its uses at install, as for a site', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    expect(use.granted(SITE)).toEqual([])
    expect(use.granted(ASSISTANT)).toMatchObject([{ code: CODE, group: 'spend', askedAtInstall: true, dailyBudget: DEFAULT_DAILY_BUDGET }])
  })

  it('stays what it was when the group is allowed again with no number, and changes when the person sets one', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 5000 }))
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend']))
    expect(use.granted(SITE)[0]?.dailyBudget).toBe(5000)
    expect(use.setDailyBudget(SITE, CODE, 'spend', 9000)).toBe(true)
    expect(use.granted(SITE)[0]?.dailyBudget).toBe(9000)
    expect(use.setDailyBudget(ASSISTANT, CODE, 'spend', 9000)).toBe(false)
  })

  it('is set on the grant of an integration by its principal', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']))
    expect(use.setDailyBudget(ASSISTANT, CODE, 'spend', 777)).toBe(true)
    expect(use.granted(SITE)).toEqual([])
    expect(use.budgets.open(ASSISTANT, CODE, 'spend')).toBeDefined()
  })

  it('is no bigger than a module may state', () => {
    expect(MAX_DAILY_BUDGET).toBe(METER_LIMITS.maxAmount)
  })
})

describe('the budget a call is held to', () => {
  it('lets calls through until the day\'s total reaches the budget, then refuses with limit and the reason budget', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 1000 }))
    spent(use, SITE, CODE, 'spend', 600)
    spent(use, SITE, CODE, 'spend', 399)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
    spent(use, SITE, CODE, 'spend', 1)
    const refused = refusal(() => use.budgets.open(SITE, CODE, 'spend'))
    expect(refused).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(BUDGET_REASON).toBe('budget')
  })

  it('lets a call that is under way finish after the budget is crossed, and refuses the next one', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    const first = use.budgets.open(SITE, CODE, 'spend')
    const second = use.budgets.open(SITE, CODE, 'spend')
    first.count(80)
    second.count(80)
    expect(refusal(() => use.budgets.open(SITE, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('counts a call once, however many times it is told', () => {
    const { use, ledger } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend']))
    const call = use.budgets.open(SITE, CODE, 'spend')
    call.count(50)
    call.count(50)
    expect(ledger.used(SITE, CODE, 'spend')).toBe(50)
  })

  it('counts an integration against the integration\'s budget, apart from its site\'s, and refuses it past its own', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 1000 }))
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 300 }), { askedAtInstall: true })
    spent(use, ASSISTANT, CODE, 'spend', 300)
    expect(refusal(() => use.budgets.open(ASSISTANT, CODE, 'spend'))).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
    spent(use, SITE, CODE, 'spend', 1000)
    expect(refusal(() => use.budgets.open(SITE, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('holds an integration granted at install to the default when nobody changed it', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    spent(use, ASSISTANT, CODE, 'spend', DEFAULT_DAILY_BUDGET)
    expect(refusal(() => use.budgets.open(ASSISTANT, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('holds an extension to its budget too, as the holder of a grant', () => {
    const { use } = build()
    use.grant(EXTENSION, use.plan(EXTENSION, [CODE]), allow(CODE, ['spend'], { spend: 10 }))
    spent(use, EXTENSION, CODE, 'spend', 10)
    expect(refusal(() => use.budgets.open(EXTENSION, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('reads a row with no budget (one written before the group was metered) as the default', () => {
    const { use, grants } = build()
    grants.grant(SITE, CODE, ['spend'], { duration: 'remembered' })
    expect(grants.granted(SITE)[0]?.dailyBudget).toBeUndefined()
    spent(use, SITE, CODE, 'spend', DEFAULT_DAILY_BUDGET - 1)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
    spent(use, SITE, CODE, 'spend', 1)
    expect(refusal(() => use.budgets.open(SITE, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('starts the budget again at local midnight', () => {
    const { use, advance } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 10 }))
    spent(use, SITE, CODE, 'spend', 10)
    expect(refusal(() => use.budgets.open(SITE, CODE, 'spend')).platformCode).toBe(BUDGET_REASON)
    advance(26 * 3_600_000)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
  })

  it('counts the one module once however the code was asked, so a second grant does not double the budget', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE, PROFILED]), { decision: 'remembered', groups: [{ code: CODE, groups: ['spend'], budgets: { spend: 100 } }, { code: PROFILED, groups: ['spend'], budgets: { spend: 100 } }] })
    spent(use, SITE, CODE, 'spend', 100)
    expect(refusal(() => use.budgets.open(SITE, PROFILED, 'spend')).platformCode).toBe(BUDGET_REASON)
  })

  it('refuses a caller that holds no grant of the group, and a principal that cannot hold one', () => {
    const { use } = build()
    expect(refusal(() => use.budgets.open(SITE, CODE, 'spend')).code).toBe('denied')
    expect(refusal(() => use.budgets.open('internal:browser', CODE, 'spend')).code).toBe('internal')
  })
})

describe('what a report reads', () => {
  it('gives today\'s use, the budget and the refusals of each holder and group, and names no site', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    spent(use, SITE, CODE, 'spend', 100)
    refusal(() => use.budgets.open(SITE, CODE, 'spend'))
    spent(use, ASSISTANT, CODE, 'spend', 7)
    const readings = [...use.budgets.readings()].sort((a, b) => a.kind.localeCompare(b.kind))
    expect(readings).toEqual([
      { kind: 'integration', code: CODE, group: 'spend', used: 7, budget: DEFAULT_DAILY_BUDGET, refused: 0 },
      { kind: 'site', code: CODE, group: 'spend', used: 100, budget: 100, refused: 1 }
    ])
    expect(JSON.stringify(readings)).not.toContain('bisq')
  })

  it('has no budget to give for use whose grant was taken back', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend']))
    spent(use, SITE, CODE, 'spend', 3)
    use.revoke(SITE, CODE)
    expect(use.budgets.readings()).toEqual([{ kind: 'site', code: CODE, group: 'spend', used: 3, budget: null, refused: 0 }])
  })
})
