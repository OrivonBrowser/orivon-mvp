// What the pages where the person sees and sets a daily budget read and change: a holder's metered groups with today's use, the budget
// applied to every grant of the module's group at once, and the count of budgets the person set, for the report.
import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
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

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const metered = meteredModuleJson()
  metered.profiles = { LIGHT: ['spend'] }
  const registry = createStandardRegistry([metered as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use, grants }
}

const allow = (code: string, groups: string[], budgets?: Record<string, number>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code, groups, ...(budgets === undefined ? {} : { budgets }) }] })

describe('budgets.holdings', () => {
  it('lists a holder\'s metered groups with the budget, today\'s use and the calls refused, under the module\'s code', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    use.budgets.open(SITE, CODE, 'spend').count(70)
    use.budgets.open(SITE, CODE, 'spend').count(40)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).toThrow()
    expect(use.budgets.holdings(SITE)).toEqual([{ code: CODE, group: 'spend', unit: 'tokens', budget: 100, used: 110, refused: 1 }])
  })

  it('keeps one entry for the module\'s group however it was asked for, at the largest budget the grants give', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    use.grant(SITE, use.plan(SITE, [PROFILED]), allow(PROFILED, ['spend'], { spend: 300 }))
    expect(use.budgets.holdings(SITE)).toMatchObject([{ code: CODE, group: 'spend', budget: 300 }])
  })

  it('is empty for a group that is not metered, a holder with no grant and another holder\'s grants, and answers for an integration and an extension by principal', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, ['BTC_NET_0_1']), { decision: 'remembered', groups: [{ code: 'BTC_NET_0_1', groups: ['read'] }] })
    expect(use.budgets.holdings(SITE)).toEqual([])
    expect(use.budgets.holdings(OTHER)).toEqual([])
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    expect(use.budgets.holdings(ASSISTANT)).toMatchObject([{ code: CODE, group: 'spend', budget: NO_DAILY_LIMIT, used: 0, refused: 0 }])
    expect(use.budgets.holdings(EXTENSION)).toEqual([])
  })
})

describe('budgets.change', () => {
  it('sets the budget of every grant of the module\'s group the holder has, at once', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    use.grant(SITE, use.plan(SITE, [PROFILED]), allow(PROFILED, ['spend'], { spend: 300 }))
    expect(use.budgets.change(SITE, CODE, 'spend', 5000)).toBe(true)
    expect(use.granted(SITE).map((row) => row.dailyBudget)).toEqual([5000, 5000])
    expect(use.budgets.holdings(SITE)).toMatchObject([{ budget: 5000 }])
  })

  it('applies to the next call: raising it past what was used lets a call through that the old budget refused', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    use.budgets.open(SITE, CODE, 'spend').count(100)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).toThrow()
    use.budgets.change(SITE, CODE, 'spend', 1000)
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
  })

  it('is false for a holder that holds no such grant, a group it does not hold and a code that is not the module\'s, and changes nothing', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    expect(use.budgets.change(OTHER, CODE, 'spend', 5000)).toBe(false)
    expect(use.budgets.change(SITE, CODE, 'free', 5000)).toBe(false)
    expect(use.budgets.change(SITE, PROFILED, 'spend', 5000)).toBe(false)
    expect(use.budgets.change(SITE, 'NOTHING_0_1', 'spend', 5000)).toBe(false)
    expect(use.granted(SITE)[0]?.dailyBudget).toBe(100)
  })

  it.each([0, -1, 2.5, MAX_DAILY_BUDGET + 1, Number.NaN])('throws invalid for %j and keeps the budget', (value) => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 100 }))
    expect(() => use.budgets.change(SITE, CODE, 'spend', value)).toThrow(expect.objectContaining({ code: 'invalid' }))
    expect(use.granted(SITE)[0]?.dailyBudget).toBe(100)
  })
})

describe('budgets.changes', () => {
  const counts = (use: ReturnType<typeof build>['use']): Record<string, number> => Object.fromEntries(use.budgets.changes().map(({ kind, changes }) => [kind, changes]))

  it('counts the budgets the person set, by kind of holder, and not the browser\'s default or a change that found no grant', () => {
    const { use } = build()
    expect(counts(use)).toEqual({ site: 0, integration: 0, extension: 0 })
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend']))
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend']), { askedAtInstall: true })
    expect(counts(use)).toEqual({ site: 0, integration: 0, extension: 0 })
    use.budgets.change(SITE, CODE, 'spend', 1000)
    use.budgets.change(OTHER, CODE, 'spend', 1000)
    expect(counts(use)).toEqual({ site: 1, integration: 0, extension: 0 })
    use.budgets.change(ASSISTANT, CODE, 'spend', 1000)
    expect(counts(use)).toEqual({ site: 1, integration: 1, extension: 0 })
  })

  it('counts a budget the person set in the question when it is not the default, and names no holder', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 5000 }))
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: 7000 }), { askedAtInstall: true })
    expect(counts(use)).toEqual({ site: 1, integration: 1, extension: 0 })
    expect(JSON.stringify(use.budgets.changes())).not.toContain('bisq')
  })

  it('counts the default number of a site as nothing the person set, and the same number for an integration as a choice, since an integration has no limit by default', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: DEFAULT_DAILY_BUDGET }))
    expect(counts(use)).toEqual({ site: 0, integration: 0, extension: 0 })
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), allow(CODE, ['spend'], { spend: DEFAULT_DAILY_BUDGET }), { askedAtInstall: true })
    expect(counts(use)).toEqual({ site: 0, integration: 1, extension: 0 })
  })
})
