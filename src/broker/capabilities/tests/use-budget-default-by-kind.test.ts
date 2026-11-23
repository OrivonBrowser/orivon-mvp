import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, NO_DAILY_LIMIT, UNASKED_SHARE } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { Principal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const ROOT = 'https://root.eth'
const AGENT = integrationPrincipal(SITE, 'agent') ?? ''
const EXTENSION = extensionPrincipal('a'.repeat(32)) ?? ''
const TOKENS = 'TOKENS_0_1@tokens.eth'
const ASKED = 'BTC_NET_0_1'

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use, grants }
}

type Built = ReturnType<typeof build>

/** The answer to the question about the metered group, with no figure in it: the person was not asked one. */
const unasked: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'] }] }

const refusal = (work: () => unknown): { code?: string, platformCode?: string } => {
  try {
    work()
  } catch (error) {
    return error as { code?: string, platformCode?: string }
  }
  return {}
}

const spend = (built: Built, holder: Principal, amount: number, root?: string): void => { built.use.budgets.open(holder, TOKENS, 'spend', root).count(amount) }
const refused = (built: Built, holder: Principal, root?: string) => refusal(() => built.use.budgets.open(holder, TOKENS, 'spend', root))

/** The holder is granted the metered group with no figure: an integration the way an install gives it, a site or an extension the way a page's question does. */
function give (built: Built, holder: Principal): void {
  if (holder === AGENT) built.use.grantPrincipal(holder, built.use.plan(SITE, [TOKENS]), unasked, { askedAtInstall: true })
  else built.use.grant(holder, built.use.plan(holder, [TOKENS]), unasked)
}

describe('the daily budget a holder gets when the person set none', () => {
  it('is no limit for an integration, and the default number for a site and an extension', () => {
    const built = build()
    for (const holder of [AGENT, SITE, EXTENSION]) give(built, holder)
    expect(built.use.budgets.holdings(AGENT)[0]?.budget).toBe(NO_DAILY_LIMIT)
    expect(built.use.budgets.holdings(SITE)[0]?.budget).toBe(DEFAULT_DAILY_BUDGET)
    expect(built.use.budgets.holdings(EXTENSION)[0]?.budget).toBe(DEFAULT_DAILY_BUDGET)
  })

  it('writes the default number into the row of a site and an extension, and no figure into an integration\'s', () => {
    const built = build()
    for (const holder of [AGENT, SITE, EXTENSION]) give(built, holder)
    expect(built.use.granted(AGENT)[0]).not.toHaveProperty('dailyBudget')
    expect(built.use.granted(SITE)[0]?.dailyBudget).toBe(DEFAULT_DAILY_BUDGET)
    expect(built.use.granted(EXTENSION)[0]?.dailyBudget).toBe(DEFAULT_DAILY_BUDGET)
  })

  it('never refuses an integration, and refuses a site and an extension once the default is spent', () => {
    const built = build()
    for (const holder of [AGENT, SITE, EXTENSION]) give(built, holder)
    for (const holder of [AGENT, SITE, EXTENSION]) spend(built, holder, DEFAULT_DAILY_BUDGET)
    expect(refused(built, AGENT)).toEqual({})
    expect(refused(built, SITE)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(refused(built, EXTENSION)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
  })

  it('still counts what an integration with no limit spends, for the report', () => {
    const built = build()
    give(built, AGENT)
    spend(built, AGENT, 3 * DEFAULT_DAILY_BUDGET)
    expect(built.use.budgets.readings()).toEqual([expect.objectContaining({ kind: 'integration', used: 3 * DEFAULT_DAILY_BUDGET, budget: NO_DAILY_LIMIT, refused: 0, figure: 'unasked' })])
  })

  it('is the number the person typed, for an integration, when the person set one: it is refused at that number and read as set', () => {
    const built = build()
    built.use.grantPrincipal(AGENT, built.use.plan(SITE, [TOKENS]), { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], budgets: { spend: DEFAULT_DAILY_BUDGET } }] }, { askedAtInstall: true })
    expect(built.use.granted(AGENT)[0]?.dailyBudget, 'the default number typed by the person is a figure of theirs').toBe(DEFAULT_DAILY_BUDGET)
    spend(built, AGENT, DEFAULT_DAILY_BUDGET)
    expect(refused(built, AGENT)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(built.use.budgets.readings()[0]).toMatchObject({ budget: DEFAULT_DAILY_BUDGET, figure: 'set' })
  })
})

describe('a site that reaches a model through an integration with no limit', () => {
  /** The integration holds no figure; the site is asked about `ASKED` and answers with no figure of its own for what it may use through it. */
  function reached (): Built {
    const built = build()
    give(built, AGENT)
    built.use.grant(ROOT, built.use.plan(ROOT, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'] }] })
    return built
  }

  it('is held to a share of the default, not to the integration\'s absence of a limit', () => {
    const built = reached()
    const share = Math.floor(DEFAULT_DAILY_BUDGET * UNASKED_SHARE)
    spend(built, AGENT, share - 1, ROOT)
    expect(refused(built, AGENT, ROOT)).toEqual({})
    spend(built, AGENT, 1, ROOT)
    expect(refused(built, AGENT, ROOT)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
  })

  it('leaves the integration itself, and the person\'s own use of it, unrefused after the site is refused', () => {
    const built = reached()
    spend(built, AGENT, DEFAULT_DAILY_BUDGET, ROOT)
    expect(refused(built, AGENT, ROOT)).toMatchObject({ platformCode: BUDGET_REASON })
    expect(refused(built, AGENT)).toEqual({})
  })

  it('is held to the figure it was given when it was asked one, in place of the share', () => {
    const built = build()
    give(built, AGENT)
    built.use.grant(ROOT, built.use.plan(ROOT, [ASKED]), {
      decision: 'remembered',
      groups: [{ code: ASKED, groups: ['read'], through: { read: { code: TOKENS, group: 'spend', dailyBudget: 1000 } } }]
    })
    spend(built, AGENT, 999, ROOT)
    expect(refused(built, AGENT, ROOT)).toEqual({})
    spend(built, AGENT, 1, ROOT)
    expect(refused(built, AGENT, ROOT)).toMatchObject({ platformCode: BUDGET_REASON })
  })
})
