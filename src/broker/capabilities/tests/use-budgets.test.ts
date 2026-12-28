import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import { METER_LIMITS, type StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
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

  it('is no figure at all for an integration granted its uses at install: its default is no limit, read and never written', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    expect(use.granted(SITE)).toEqual([])
    expect(use.granted(ASSISTANT)).toMatchObject([{ code: CODE, group: 'spend', askedAtInstall: true }])
    expect(use.granted(ASSISTANT)[0]).not.toHaveProperty('dailyBudget')
    expect(use.budgets.holdings(ASSISTANT)).toMatchObject([{ code: CODE, group: 'spend', budget: NO_DAILY_LIMIT }])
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

  it('never refuses an integration granted at install when nobody set a limit, however much it has spent, and counts every call', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    for (let call = 0; call < 20; call += 1) spent(use, ASSISTANT, CODE, 'spend', DEFAULT_DAILY_BUDGET)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend')).not.toThrow()
    expect(use.budgets.holdings(ASSISTANT)).toMatchObject([{ budget: NO_DAILY_LIMIT, used: 20 * DEFAULT_DAILY_BUDGET, refused: 0 }])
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

describe('a nested call: the share of the site it serves', () => {
  const ROOT_A = 'https://a.eth'
  const ROOT_B = 'https://b.eth'
  const ROOT_C = 'https://c.eth'

  /** An integration that holds the group under `budget`, and a ledger to read what was counted. */
  function held (budget: number) {
    const built = build()
    built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: budget }), { askedAtInstall: true })
    return built
  }
  const through = (use: ReturnType<typeof build>['use'], root: string | undefined, amount: number): void => { use.budgets.open(ASSISTANT, CODE, 'spend', root).count(amount) }
  const refusedFor = (use: ReturnType<typeof build>['use'], root: string | undefined) => refusal(() => use.budgets.open(ASSISTANT, CODE, 'spend', root))

  it('refuses a site that has spent half of the integration\'s budget through it, with the words of a spent day, while another site is still answered', () => {
    const { use } = held(1000)
    through(use, ROOT_A, 499)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_A)).not.toThrow()
    through(use, ROOT_A, 1)
    const refused = refusedFor(use, ROOT_A)
    expect(refused).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON, message: 'the daily budget for this is spent' })
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_B)).not.toThrow()
    expect(refusal(() => use.budgets.open(ASSISTANT, CODE, 'spend')).code, 'the integration\'s own call has no share to spend').toBeUndefined()
  })

  it('refuses with the very words the integration\'s total is refused with', () => {
    const spentDay = held(100)
    through(spentDay.use, undefined, 100)
    const spentShare = held(100)
    through(spentShare.use, ROOT_A, 50)
    const words = (error: { code?: string, platformCode?: string }): unknown => ({ code: error.code, platformCode: error.platformCode, message: (error as Error).message })
    expect(words(refusedFor(spentShare.use, ROOT_A))).toEqual(words(refusedFor(spentDay.use, undefined)))
    expect(words(refusedFor(spentShare.use, ROOT_A))).toEqual({ code: 'limit', platformCode: BUDGET_REASON, message: 'the daily budget for this is spent' })
  })

  it('counts a call under the integration\'s total and under its root, once', () => {
    const { use, ledger } = held(1000)
    const call = use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_A)
    call.count(30)
    call.count(30)
    expect(ledger.used(ASSISTANT, CODE, 'spend')).toBe(30)
    expect(ledger.usedForRoot(ASSISTANT, CODE, 'spend', ROOT_A)).toBe(30)
    through(use, undefined, 5)
    expect(ledger.used(ASSISTANT, CODE, 'spend')).toBe(35)
    expect(ledger.usedForRoot(ASSISTANT, CODE, 'spend', ROOT_A)).toBe(30)
  })

  it('still holds the integration to its total, however many sites share it', () => {
    const { use } = held(100)
    through(use, ROOT_A, 40)
    through(use, ROOT_B, 40)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_C)).not.toThrow()
    through(use, ROOT_C, 40)
    expect(refusedFor(use, 'https://d.eth'), 'a site that spent nothing is refused: the day is spent').toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(refusedFor(use, undefined), 'and so is the integration\'s own call').toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
  })

  it('is half the budget rounded down, and at least one token', () => {
    for (const [budget, share] of [[101, 50], [3, 1], [2, 1], [1, 1], [1_000_000_000, 500_000_000]] as const) {
      const { use } = held(budget)
      if (share > 1) through(use, ROOT_A, share - 1)
      expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_A), `${String(budget)}: under the share`).not.toThrow()
      through(use, ROOT_A, 1)
      expect(refusedFor(use, ROOT_A).platformCode, `${String(budget)}: at the share`).toBe(BUDGET_REASON)
    }
  })

  it('follows the budget the person sets for the integration', () => {
    const { use } = held(100)
    through(use, ROOT_A, 50)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
    expect(use.setDailyBudget(ASSISTANT, CODE, 'spend', 1000)).toBe(true)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_A)).not.toThrow()
  })

  it('counts a call the integration makes on its own behalf, or for itself as the root, against the total only', () => {
    const { use, ledger } = held(100)
    through(use, ASSISTANT, 60)
    through(use, undefined, 10)
    expect(ledger.used(ASSISTANT, CODE, 'spend')).toBe(70)
    expect(ledger.usedForRoot(ASSISTANT, CODE, 'spend', ASSISTANT)).toBe(0)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ASSISTANT)).not.toThrow()
  })

  it('counts the calls it refuses for the integration, as it counts a spent day', () => {
    const { use, ledger } = held(100)
    through(use, ROOT_A, 50)
    refusedFor(use, ROOT_A)
    refusedFor(use, ROOT_A)
    expect(ledger.refused(ASSISTANT, CODE, 'spend')).toBe(2)
  })

  it('is never in what the page of the integration reads, and a report reads it as the site\'s use against its figure, naming neither', () => {
    const { use } = held(100)
    through(use, ROOT_A, 50)
    expect(use.budgets.holdings(ASSISTANT)).toEqual([{ code: CODE, group: 'spend', unit: 'tokens', budget: 100, used: 50, refused: 0 }])
    expect(use.budgets.readings()).toEqual([
      { kind: 'integration', code: CODE, group: 'spend', used: 50, budget: 100, refused: 0, figure: 'set' },
      { kind: 'site-through-integration', code: CODE, group: 'spend', used: 50, budget: 50, refused: 0, figure: 'unasked' }
    ])
    expect(JSON.stringify([use.budgets.holdings(ASSISTANT), use.budgets.readings()])).not.toMatch(/a\.eth|[0-9a-f]{64}/)
  })

  it('starts again at local midnight', () => {
    const { use, advance } = held(100)
    through(use, ROOT_A, 50)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
    advance(26 * 3_600_000)
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT_A)).not.toThrow()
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
      { kind: 'integration', code: CODE, group: 'spend', used: 7, budget: NO_DAILY_LIMIT, refused: 0, figure: 'unasked' },
      { kind: 'site', code: CODE, group: 'spend', used: 100, budget: 100, refused: 1, figure: 'set' }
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
