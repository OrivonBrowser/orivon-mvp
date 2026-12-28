import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
import type { DailyBudget, ThroughBudget } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const ROOT_A = 'https://a.eth'
const ROOT_B = 'https://b.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const TOKENS = 'TOKENS_0_1@tokens.eth'
const ASKED = 'BTC_NET_0_1'

function build () {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use, grants, meter }
}

type Built = ReturnType<typeof build>

const figure = (dailyBudget: number, code = TOKENS, group = 'spend'): ThroughBudget => ({ code, group, dailyBudget })

/** The answer a question gives for `read` of the asked code, with the figure it settled for what the site may use through the integrations that answer it. */
const answer = (through?: Readonly<Record<string, ThroughBudget>>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], ...(through === undefined ? {} : { through }) }] })

/** The integration holds the metered group under `budget`; a site is asked about the asked code and answers with `through`. */
function held (budget: DailyBudget, sites: ReadonlyArray<readonly [string, ThroughBudget | undefined]> = []): Built {
  const built = build()
  const tokens: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], budgets: { spend: budget } }] }
  built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [TOKENS]), tokens, { askedAtInstall: true })
  for (const [site, given] of sites) built.use.grant(site, built.use.plan(site, [ASKED]), answer(given === undefined ? undefined : { read: given }))
  return built
}

const through = (use: Built['use'], root: string | undefined, amount: number): void => { use.budgets.open(ASSISTANT, TOKENS, 'spend', root).count(amount) }

function refusal (work: () => unknown): { code?: string, platformCode?: string } {
  try {
    work()
  } catch (error) {
    return error as { code?: string, platformCode?: string }
  }
  return {}
}

const refusedFor = (use: Built['use'], root: string | undefined) => refusal(() => use.budgets.open(ASSISTANT, TOKENS, 'spend', root))

describe('a site\'s own figure for what it may use through an integration', () => {
  it('refuses the site once it has used its figure, though half of the integration\'s budget is far more', () => {
    const { use } = held(1000, [[ROOT_A, figure(100)]])
    through(use, ROOT_A, 99)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    through(use, ROOT_A, 1)
    expect(refusedFor(use, ROOT_A)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON, message: 'the daily budget for this is spent' })
  })

  it('lets the site use more than half of the budget when its figure is more, and still holds it to the integration\'s total', () => {
    const { use } = held(1000, [[ROOT_A, figure(800)]])
    through(use, ROOT_A, 700)
    expect(refusedFor(use, ROOT_A), 'seven hundred is past half and under the figure').toEqual({})
    through(use, ROOT_B, 300)
    expect(refusedFor(use, ROOT_A), 'the total of a thousand is spent, whatever the figure says').toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
  })

  it('holds a site that has no figure to half of the integration\'s budget, as it was held before figures were asked', () => {
    const { use } = held(1000, [[ROOT_A, undefined]])
    through(use, ROOT_A, 499)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    through(use, ROOT_A, 1)
    expect(refusedFor(use, ROOT_A)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
  })

  it('holds a site with no grant at all, and a root that is not a site, to half as well', () => {
    for (const root of ['https://nobody.eth', extensionPrincipal('b'.repeat(32)) ?? '', 'load of bisq.eth', integrationPrincipal(ROOT_B, 'other') ?? '']) {
      const { use } = held(1000)
      through(use, root, 500)
      expect(refusedFor(use, root), root).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    }
  })

  it('gives each site its own figure, so one site\'s does not move another\'s', () => {
    const { use } = held(1000, [[ROOT_A, figure(10)], [ROOT_B, figure(900)]])
    through(use, ROOT_A, 10)
    through(use, ROOT_B, 600)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
    expect(refusedFor(use, ROOT_B)).toEqual({})
  })

  it('is the largest figure among the site\'s rows for the metered group', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(100)]])
    grants.grant(ROOT_A, 'XMR_0_1', ['send'], { duration: 'remembered', through: { send: figure(300) } })
    through(use, ROOT_A, 250)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    through(use, ROOT_A, 50)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
  })

  it('does not apply a figure given for another metered group', () => {
    const { use, grants } = held(1000)
    grants.grant(ROOT_A, ASKED, ['read'], { duration: 'remembered', through: { read: figure(10, TOKENS, 'other') } })
    grants.grant(ROOT_B, ASKED, ['read'], { duration: 'remembered', through: { read: figure(10, 'BYTES_0_1@bytes.eth', 'spend') } })
    for (const root of [ROOT_A, ROOT_B]) {
      through(use, root, 400)
      expect(refusedFor(use, root), root).toEqual({})
    }
  })

  it('does not apply once the site\'s grant is revoked: the site reads as one that was never asked', () => {
    const { use } = held(1000, [[ROOT_A, figure(10)]])
    through(use, ROOT_A, 10)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
    expect(use.revoke(ROOT_A, ASKED, 'read')).toBe(true)
    expect(refusedFor(use, ROOT_A)).toEqual({})
  })

  it('counts the refused call in the integration\'s refused calls, like a spent day', () => {
    const { use } = held(1000, [[ROOT_A, figure(10)]])
    through(use, ROOT_A, 10)
    refusedFor(use, ROOT_A)
    expect(use.budgets.holdings(ASSISTANT)[0]).toMatchObject({ used: 10, refused: 1 })
  })

  it('leaves the integration\'s own call to its total alone', () => {
    const { use } = held(1000, [[ROOT_A, figure(10)]])
    through(use, ROOT_A, 10)
    expect(refusedFor(use, undefined)).toEqual({})
  })
})

describe('a holder with no limit', () => {
  it('still caps a site that has a figure, at the figure', () => {
    const { use } = held(NO_DAILY_LIMIT, [[ROOT_A, figure(100)]])
    through(use, ROOT_A, 100)
    expect(refusedFor(use, ROOT_A)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(refusedFor(use, ROOT_B), 'a site with room left is answered').toEqual({})
  })

  it('holds a site with no figure to half of the default, so it is capped although the holder is not', () => {
    const { use } = held(NO_DAILY_LIMIT, [[ROOT_A, undefined]])
    through(use, ROOT_A, DEFAULT_DAILY_BUDGET / 2 - 1)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    through(use, ROOT_A, 1)
    expect(refusedFor(use, ROOT_A).platformCode).toBe(BUDGET_REASON)
  })

  it('never refuses the holder\'s own calls, however much a site has spent', () => {
    const { use } = held(NO_DAILY_LIMIT, [[ROOT_A, figure(100)]])
    through(use, ROOT_A, 100)
    through(use, undefined, 5_000_000)
    expect(refusedFor(use, undefined)).toEqual({})
  })
})

describe('what an answer may carry', () => {
  it('records a figure for an allowed group of a site, with the module\'s code', () => {
    const { use } = held(1000, [[ROOT_A, figure(123)]])
    expect(use.granted(ROOT_A)[0]?.throughBudgets).toEqual([figure(123)])
  })

  it('records nothing for a number that is no budget, and no limit is no figure for a site', () => {
    for (const dailyBudget of [0, -1, 2.5, Number.NaN, MAX_DAILY_BUDGET + 1, NO_DAILY_LIMIT as unknown as number]) {
      const { use } = held(1000, [[ROOT_A, figure(dailyBudget)]])
      expect(use.granted(ROOT_A)[0]?.throughBudgets, String(dailyBudget)).toBeUndefined()
      expect(use.granted(ROOT_A)[0]?.group, 'the group is granted all the same').toBe('read')
    }
  })

  it('records nothing for a metered group the module does not meter, a code no module defines, or a group that is itself metered', () => {
    for (const given of [figure(5, ASKED, 'read'), figure(5, 'NOPE_0_1', 'spend'), figure(5, 'not a code', 'spend')]) {
      const { use } = held(1000, [[ROOT_A, given]])
      expect(use.granted(ROOT_A)[0]?.throughBudgets, JSON.stringify(given)).toBeUndefined()
    }
    const { use } = build()
    use.grant(ROOT_A, use.plan(ROOT_A, [TOKENS]), { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], through: { spend: figure(5) } }] })
    expect(use.granted(ROOT_A)[0]?.throughBudgets, 'a metered group has its own budget, not a figure for another').toBeUndefined()
  })

  it('records nothing for a group the answer did not allow, or a figure given for a group that is not the one asked', () => {
    const { use } = build()
    use.grant(ROOT_A, use.plan(ROOT_A, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], through: { broadcast: figure(5), nope: figure(5) } }] })
    expect(use.granted(ROOT_A).map((row) => row.throughBudgets)).toEqual([undefined])
  })

  it('records nothing for an integration or an extension: only a site is a root with a figure', () => {
    const built = build()
    built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [ASKED]), answer({ read: figure(5) }), { askedAtInstall: true })
    expect(built.grants.granted(ASSISTANT).map((row) => row.throughBudgets)).toEqual([undefined])
  })

  it('does not count a figure as a budget the person changed', () => {
    const { use } = held(1000, [[ROOT_A, figure(5)]])
    expect(use.budgets.changes().find(({ kind }) => kind === 'site')?.changes).toBe(0)
  })

  it('does not set the site\'s own budget, which is only for a metered group the site holds', () => {
    const { use } = held(1000, [[ROOT_A, figure(5)]])
    expect(use.granted(ROOT_A)[0]?.dailyBudget).toBeUndefined()
  })
})
