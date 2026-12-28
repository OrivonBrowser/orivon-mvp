import { describe, expect, it } from 'vitest'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
import type { DailyBudget } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const ROOT = 'https://a.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const EXTENSION = extensionPrincipal('a'.repeat(32)) ?? ''
const TOKENS = 'TOKENS_0_1@tokens.eth'
const ASKED = 'BTC_NET_0_1'

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use }
}

const tokens = (budget: DailyBudget): CodeGrantAnswer => ({ decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], budgets: { spend: budget } }] })

const refused = (work: () => unknown): boolean => {
  try {
    work()
  } catch {
    return true
  }
  return false
}

describe('which figure a refused call of a metered group reached', () => {
  it('is the site\'s own budget when the site is the caller, with the figure and the day\'s use', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [TOKENS]), tokens(100))
    use.budgets.open(SITE, TOKENS, 'spend').count(100)
    expect(refused(() => use.budgets.open(SITE, TOKENS, 'spend'))).toBe(true)
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toEqual({ kind: 'own', site: SITE, code: TOKENS, group: 'spend', budget: 100, used: 100 })
  })

  it('is nothing while the site has room, and for a site with no limit however much it used', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [TOKENS]), tokens(100))
    use.budgets.open(SITE, TOKENS, 'spend').count(99)
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toBeUndefined()
    use.budgets.change(SITE, TOKENS, 'spend', NO_DAILY_LIMIT)
    use.budgets.open(SITE, TOKENS, 'spend').count(10_000)
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toBeUndefined()
  })

  it('is nothing for a holder with no grant of the group, and for a code no module defines', () => {
    const { use } = build()
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toBeUndefined()
    use.grant(SITE, use.plan(SITE, [TOKENS]), tokens(100))
    expect(use.budgets.spent(SITE, 'NOTHING_0_1', 'spend')).toBeUndefined()
  })

  it('is the figure the site is held to when an integration answers for it, and not the integration\'s total', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [TOKENS]), tokens(1000), { askedAtInstall: true })
    use.grant(ROOT, use.plan(ROOT, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], through: { read: { code: TOKENS, group: 'spend', dailyBudget: 100 } } }] })
    use.budgets.open(ASSISTANT, TOKENS, 'spend', ROOT).count(100)
    expect(refused(() => use.budgets.open(ASSISTANT, TOKENS, 'spend', ROOT))).toBe(true)
    expect(use.budgets.spent(ASSISTANT, TOKENS, 'spend', ROOT)).toEqual({ kind: 'through', site: ROOT, code: TOKENS, group: 'spend', budget: 100, used: 100 })
  })

  it('is nothing when the integration\'s own total is spent, even for a site whose figure is spent too: that budget is the integration\'s', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [TOKENS]), tokens(100), { askedAtInstall: true })
    use.grant(ROOT, use.plan(ROOT, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], through: { read: { code: TOKENS, group: 'spend', dailyBudget: 50 } } }] })
    use.budgets.open(ASSISTANT, TOKENS, 'spend', ROOT).count(100)
    expect(refused(() => use.budgets.open(ASSISTANT, TOKENS, 'spend', ROOT))).toBe(true)
    expect(use.budgets.spent(ASSISTANT, TOKENS, 'spend', ROOT)).toBeUndefined()
    expect(use.budgets.spent(ASSISTANT, TOKENS, 'spend')).toBeUndefined()
  })

  it('is nothing for an integration called by something that is not a site, and for an extension\'s own budget', () => {
    const { use } = build()
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [TOKENS]), tokens(1000), { askedAtInstall: true })
    use.budgets.open(ASSISTANT, TOKENS, 'spend', EXTENSION).count(500)
    expect(refused(() => use.budgets.open(ASSISTANT, TOKENS, 'spend', EXTENSION))).toBe(true)
    expect(use.budgets.spent(ASSISTANT, TOKENS, 'spend', EXTENSION)).toBeUndefined()
    use.grant(EXTENSION, use.plan(EXTENSION, [TOKENS]), tokens(10))
    use.budgets.open(EXTENSION, TOKENS, 'spend').count(10)
    expect(refused(() => use.budgets.open(EXTENSION, TOKENS, 'spend'))).toBe(true)
    expect(use.budgets.spent(EXTENSION, TOKENS, 'spend')).toBeUndefined()
  })

  it('takes back the refusal it counted when the call went on, never below none', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [TOKENS]), tokens(100))
    use.budgets.open(SITE, TOKENS, 'spend').count(100)
    expect(refused(() => use.budgets.open(SITE, TOKENS, 'spend'))).toBe(true)
    expect(use.budgets.holdings(SITE)[0]?.refused).toBe(1)
    use.budgets.unrefuse(SITE, TOKENS, 'spend')
    expect(use.budgets.holdings(SITE)[0]?.refused).toBe(0)
    use.budgets.unrefuse(SITE, TOKENS, 'spend')
    expect(use.budgets.holdings(SITE)[0]?.refused, 'there was none to take back').toBe(0)
  })

  it('moves with the person\'s change: a raised figure is no longer spent', () => {
    const { use } = build()
    use.grant(SITE, use.plan(SITE, [TOKENS]), tokens(100))
    use.budgets.open(SITE, TOKENS, 'spend').count(100)
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toBeDefined()
    use.budgets.change(SITE, TOKENS, 'spend', 400)
    expect(use.budgets.spent(SITE, TOKENS, 'spend')).toBeUndefined()
    expect(refused(() => use.budgets.open(SITE, TOKENS, 'spend'))).toBe(false)
  })
})
