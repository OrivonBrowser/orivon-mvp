// What the person reads and changes of a site's figure for an integration: the lines `use.budgets.through` gives (the site's use through the
// integration against the figure it is held to, else the share it is held to), the door `changeThrough` sets the figure on the site's rows
// through, and what the report states of the same use. Main's doors: none of them is a page's.
import { describe, expect, it } from 'vitest'
import { BUDGET_REASON } from '../../../contracts/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { meteredModuleJson, moduleJson } from '../../../standards/tests/module-fixture.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { CodeGrantLedger } from '../../grants/code-grant-ledger.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../grants/code-grant-storage.js'
import type { CodeGrantStorage, DailyBudget, PersistedCodeGrant, ThroughBudget } from '../../grants/code-grant-storage.js'
import { MeterLedger } from '../../grants/meter-ledger.js'
import { extensionPrincipal, integrationPrincipal } from '../../policy/principal.js'
import type { CodeGrantAnswer } from '../../use-contracts.js'
import { createUseCapability } from '../use.js'

const SITE = 'https://bisq.eth'
const ROOT_A = 'https://a.eth'
const ROOT_B = 'https://b.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const SECOND = integrationPrincipal(SITE, 'second') ?? ''
const TOKENS = 'TOKENS_0_1@tokens.eth'
const BYTES = 'BYTES_0_1@bytes.eth'
const ASKED = 'BTC_NET_0_1'

function memoryStorage (): CodeGrantStorage {
  const files = new Map<string, readonly PersistedCodeGrant[]>()
  return { read: (principal) => files.get(principal), write: (principal, grants) => { files.set(principal, grants) }, delete: (principal) => { files.delete(principal) }, listPrincipals: () => [...files.keys()] }
}

/** A second metered module, so an integration can hold two metered groups. */
function bytesModuleJson (): Record<string, any> {
  const module = meteredModuleJson()
  module['code'] = BYTES
  module['title'] = 'Bytes'
  module['groups'] = { upload: { ...module['groups'].spend, words: 'Send bytes' } }
  for (const fn of Object.values<Record<string, unknown>>(module['functions'])) fn['group'] = 'upload'
  return module
}

function build (storage?: CodeGrantStorage) {
  const now = 1000
  const meter = new MeterLedger({ now: () => now })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, bytesModuleJson() as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ ...(storage === undefined ? {} : { storage }), now: () => now, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => now, canonical: (origin) => origin, meter })
  return { use, grants, meter }
}

type Built = ReturnType<typeof build>

const figure = (dailyBudget: number, code = TOKENS, group = 'spend'): ThroughBudget => ({ code, group, dailyBudget })

const answer = (groups: readonly string[], through?: Readonly<Record<string, ThroughBudget>>): CodeGrantAnswer =>
  ({ decision: 'remembered', groups: [{ code: ASKED, groups, ...(through === undefined ? {} : { through }) }] })

/** The integration holds the metered group under `budget`; each site is allowed `read` and `broadcast` of the asked code, `read` with the figure when one is given. */
function held (budget: DailyBudget, sites: ReadonlyArray<readonly [string, ThroughBudget | undefined]> = [], storage?: CodeGrantStorage): Built {
  const built = build(storage)
  const tokens: CodeGrantAnswer = { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], budgets: { spend: budget } }] }
  built.use.grantPrincipal(ASSISTANT, built.use.plan(SITE, [TOKENS]), tokens, { askedAtInstall: true })
  for (const [site, given] of sites) built.use.grant(site, built.use.plan(site, [ASKED]), answer(['read', 'broadcast'], given === undefined ? undefined : { read: given }))
  return built
}

const spend = (use: Built['use'], root: string | undefined, amount: number): void => { use.budgets.open(ASSISTANT, TOKENS, 'spend', root).count(amount) }

function refusal (work: () => unknown): { code?: string, platformCode?: string, message?: string } {
  try {
    work()
  } catch (error) {
    return error as { code?: string, platformCode?: string }
  }
  return {}
}

const refusedFor = (use: Built['use'], root: string | undefined) => refusal(() => use.budgets.open(ASSISTANT, TOKENS, 'spend', root))

describe('the lines of a site\'s use through an integration', () => {
  it('says the use the site made through the integration against the figure its grant carries', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    spend(use, ROOT_A, 120)
    expect(use.budgets.through(ROOT_A, ASSISTANT)).toEqual([{ code: TOKENS, group: 'spend', unit: 'tokens', used: 120, budget: 300, set: true, holderBudget: 1000 }])
  })

  it('says the share a site is held to when the grant carries no figure, and that nobody set it', () => {
    const { use } = held(1000, [[ROOT_A, undefined]])
    spend(use, ROOT_A, 5)
    expect(use.budgets.through(ROOT_A, ASSISTANT)).toEqual([{ code: TOKENS, group: 'spend', unit: 'tokens', used: 5, budget: 500, set: false, holderBudget: 1000 }])
  })

  it('says the share of the default for a holder with no limit, and that the holder has none', () => {
    const { use } = held(NO_DAILY_LIMIT, [[ROOT_A, undefined], [ROOT_B, figure(40)]])
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: DEFAULT_DAILY_BUDGET / 2, set: false, holderBudget: NO_DAILY_LIMIT })
    expect(use.budgets.through(ROOT_B, ASSISTANT)[0]).toMatchObject({ budget: 40, set: true, holderBudget: NO_DAILY_LIMIT })
  })

  it('says what the broker enforces: the figure is the number a call is refused at, and the share is the one it is refused at without a figure', () => {
    for (const given of [figure(100), undefined]) {
      const { use } = held(1000, [[ROOT_A, given]])
      const line = use.budgets.through(ROOT_A, ASSISTANT)[0]
      spend(use, ROOT_A, (line?.budget ?? 0) - 1)
      expect(refusedFor(use, ROOT_A), `one under ${String(line?.budget)}`).toEqual({})
      spend(use, ROOT_A, 1)
      expect(refusedFor(use, ROOT_A), `at ${String(line?.budget)}`).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    }
  })

  it('counts only what this site spent, not another site\'s, the integration\'s own or its total', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)], [ROOT_B, figure(300)]])
    spend(use, ROOT_A, 10)
    spend(use, ROOT_B, 200)
    spend(use, undefined, 7)
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]?.used).toBe(10)
    expect(use.budgets.through(ROOT_B, ASSISTANT)[0]?.used).toBe(200)
    expect(use.budgets.through('https://nobody.eth', ASSISTANT)[0]).toMatchObject({ used: 0, set: false })
  })

  it('has a line for each metered group the integration holds, ordered by code and group, each with its own unit, figure and use, and none for a group it does not meter', () => {
    const { use, grants, meter } = held(1000, [[ROOT_A, figure(300)]])
    grants.grant(ASSISTANT, BYTES, ['upload'], { duration: 'remembered', budgets: { upload: 64 } })
    grants.grant(ASSISTANT, ASKED, ['read'], { duration: 'remembered' })
    meter.add(ASSISTANT, BYTES, 'upload', 9, ROOT_A)
    expect(use.budgets.through(ROOT_A, ASSISTANT)).toEqual([
      { code: BYTES, group: 'upload', unit: 'tokens', used: 9, budget: 32, set: false, holderBudget: 64 },
      { code: TOKENS, group: 'spend', unit: 'tokens', used: 0, budget: 300, set: true, holderBudget: 1000 }
    ])
  })

  it('is empty for an integration that holds no grant, and for one that was forgotten', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    expect(use.budgets.through(ROOT_A, SECOND)).toEqual([])
    use.forgetPrincipal(ASSISTANT)
    expect(use.budgets.through(ROOT_A, ASSISTANT)).toEqual([])
  })

  it('names neither the site nor the integration', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    spend(use, ROOT_A, 1)
    const text = JSON.stringify(use.budgets.through(ROOT_A, ASSISTANT))
    expect(text).not.toMatch(/a\.eth|bisq|assistant|integration:/)
  })

  it('refuses a holder that is not a site, and an integration that is not one', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    for (const holder of [ASSISTANT, extensionPrincipal('b'.repeat(32)) ?? '', 'internal:browser', 'integration:nope', '']) {
      expect(refusal(() => use.budgets.through(holder, ASSISTANT)), holder).toMatchObject({ code: 'internal' })
    }
    for (const integration of [ROOT_A, extensionPrincipal('b'.repeat(32)) ?? '', 'internal:browser', '']) {
      expect(refusal(() => use.budgets.through(ROOT_A, integration)), integration).toMatchObject({ code: 'internal' })
    }
  })
})

describe('changing the figure of a site', () => {
  it('sets it on every row of the site that is not metered itself, and on no row of a metered group', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)]])
    use.grant(ROOT_A, use.plan(ROOT_A, [TOKENS]), { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'], budgets: { spend: 77 } }] })
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 450)).toBe(true)
    const rows = Object.fromEntries(grants.granted(ROOT_A).map((row) => [`${row.code} ${row.group}`, row.throughBudgets]))
    expect(rows).toEqual({ [`${ASKED} read`]: [figure(450)], [`${ASKED} broadcast`]: [figure(450)], [`${TOKENS} spend`]: undefined })
    expect(grants.get(ROOT_A, TOKENS, 'spend')?.dailyBudget, 'the site\'s own budget of the metered group is not touched').toBe(77)
  })

  it('applies to the next call: lower than the use refuses at once, higher answers again', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    spend(use, ROOT_A, 200)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 150)).toBe(true)
    expect(refusedFor(use, ROOT_A)).toMatchObject({ code: 'limit', platformCode: BUDGET_REASON })
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 800)).toBe(true)
    expect(refusedFor(use, ROOT_A)).toEqual({})
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: 800, set: true })
  })

  it('keeps the day\'s use of the site and of the integration', () => {
    const { use, meter } = held(1000, [[ROOT_A, figure(300)], [ROOT_B, undefined]])
    spend(use, ROOT_A, 120)
    spend(use, ROOT_B, 30)
    use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 10)
    expect(meter.usedForRoot(ASSISTANT, TOKENS, 'spend', ROOT_A)).toBe(120)
    expect(meter.used(ASSISTANT, TOKENS, 'spend')).toBe(150)
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ used: 120, budget: 10 })
  })

  it('makes a site that was held to a share a site with a figure of its own', () => {
    const { use } = held(1000, [[ROOT_A, undefined]])
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: 500, set: false })
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 500)).toBe(true)
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: 500, set: true })
  })

  it('lowers a figure that another row of the site gave larger, because the largest applies', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)]])
    grants.grant(ROOT_A, ASKED, ['read'], { duration: 'remembered', through: { read: figure(900) } })
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]?.budget).toBe(900)
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 50)).toBe(true)
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]?.budget).toBe(50)
    spend(use, ROOT_A, 50)
    expect(refusedFor(use, ROOT_A)).toMatchObject({ platformCode: BUDGET_REASON })
  })

  it('moves no other site\'s figure, and not the integration\'s budget', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)], [ROOT_B, figure(400)]])
    use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 20)
    expect(use.budgets.through(ROOT_B, ASSISTANT)[0]).toMatchObject({ budget: 400, set: true })
    expect(grants.get(ASSISTANT, TOKENS, 'spend')?.dailyBudget).toBe(1000)
  })

  it('keeps a figure for another metered group of the same rows', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)]])
    grants.setThroughBudget(ROOT_A, ASKED, 'read', figure(60, 'BYTES_0_1@bytes.eth', 'upload'))
    use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 20)
    expect(grants.get(ROOT_A, ASKED, 'read')?.throughBudgets).toEqual([figure(60, 'BYTES_0_1@bytes.eth', 'upload'), figure(20)])
  })

  it('refuses a value that is not a whole daily budget, no limit above all, and changes nothing', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)]])
    const bad: unknown[] = [NO_DAILY_LIMIT, 'no limit', null, undefined, 0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, MAX_DAILY_BUDGET + 1, '100', {}]
    for (const value of bad) {
      expect(refusal(() => use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', value as number)), String(value)).toMatchObject({ code: 'invalid' })
    }
    expect(grants.get(ROOT_A, ASKED, 'read')?.throughBudgets).toEqual([figure(300)])
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', MAX_DAILY_BUDGET)).toBe(true)
  })

  it('is refused for a principal that is not a site', () => {
    const { use, grants } = held(1000, [[ROOT_A, figure(300)]])
    for (const holder of [ASSISTANT, extensionPrincipal('b'.repeat(32)) ?? '', 'internal:browser', 'integration:nope']) {
      expect(refusal(() => use.budgets.changeThrough(holder, TOKENS, 'spend', 20)), holder).toMatchObject({ code: 'internal' })
    }
    expect(grants.get(ASSISTANT, TOKENS, 'spend')?.throughBudgets, 'the integration keeps no figure').toBeUndefined()
    expect(grants.get(ROOT_A, ASKED, 'read')?.throughBudgets).toEqual([figure(300)])
  })

  it('is false when the code is not the module\'s own or no module defines it, the group is not one the module meters, or the site holds nothing to carry it', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    expect(use.budgets.changeThrough(ROOT_A, 'TOKENS_0_1', 'spend', 20), 'a code no module answers').toBe(false)
    expect(use.budgets.changeThrough(ROOT_A, 'NOPE_0_1@nope.eth', 'spend', 20)).toBe(false)
    expect(use.budgets.changeThrough(ROOT_A, 'not a code', 'spend', 20)).toBe(false)
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'other', 20), 'a group the module does not meter').toBe(false)
    expect(use.budgets.changeThrough(ROOT_B, TOKENS, 'spend', 20), 'a site that holds no grant').toBe(false)
    expect(use.budgets.through(ROOT_A, ASSISTANT)[0]?.budget).toBe(300)
  })

  it('is false for a code that only reaches the module (an earlier minor of a major above 0), and true for the module\'s own', () => {
    const own = 'TOKENS_1_2@tokens.eth'
    const module = meteredModuleJson()
    module['code'] = own
    const now = (): number => 1000
    const meter = new MeterLedger({ now })
    const grants = new CodeGrantLedger({ now })
    const use = createUseCapability({ ledger: grants, standards: createStandardRegistry([module as StandardModule, moduleJson() as StandardModule]), now, canonical: (origin) => origin, meter })
    use.grantPrincipal(ASSISTANT, use.plan(SITE, [own]), { decision: 'remembered', groups: [{ code: own, groups: ['spend'], budgets: { spend: 1000 } }] }, { askedAtInstall: true })
    use.grant(ROOT_A, use.plan(ROOT_A, [ASKED]), answer(['read', 'broadcast']))
    expect(use.budgets.changeThrough(ROOT_A, 'TOKENS_1_1@tokens.eth', 'spend', 20), 'an earlier minor reaches the module, but is not the code a count is kept under').toBe(false)
    expect(grants.get(ROOT_A, ASKED, 'read')?.throughBudgets).toBeUndefined()
    expect(use.budgets.changeThrough(ROOT_A, own, 'spend', 20)).toBe(true)
    expect(grants.get(ROOT_A, ASKED, 'read')?.throughBudgets).toEqual([figure(20, own)])
  })

  it('is false for a site that holds only a metered group, which has its own budget and no figure to carry', () => {
    const { use, grants } = held(1000)
    use.grant(ROOT_A, use.plan(ROOT_A, [TOKENS]), { decision: 'remembered', groups: [{ code: TOKENS, groups: ['spend'] }] })
    expect(use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 20)).toBe(false)
    expect(grants.get(ROOT_A, TOKENS, 'spend')?.throughBudgets).toBeUndefined()
  })

  it('goes with the rows: a restart finds it, a revoke of every row takes it along', () => {
    const storage = memoryStorage()
    const first = held(1000, [[ROOT_A, undefined]], storage)
    first.use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 123)
    const restarted = held(1000, [], storage)
    expect(restarted.use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: 123, set: true })
    restarted.use.revoke(ROOT_A, ASKED, 'read')
    restarted.use.revoke(ROOT_A, ASKED, 'broadcast')
    expect(restarted.use.budgets.through(ROOT_A, ASSISTANT)[0]).toMatchObject({ budget: 500, set: false })
  })

  it('counts as a budget the person set for a site, once, and an invalid one does not', () => {
    const { use } = held(1000, [[ROOT_A, undefined]])
    const sites = () => use.budgets.changes().find(({ kind }) => kind === 'site')?.changes
    expect(sites()).toBe(0)
    refusal(() => use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', NO_DAILY_LIMIT as unknown as number))
    use.budgets.changeThrough(ROOT_B, TOKENS, 'spend', 20)
    expect(sites(), 'a refusal and a change of a site that holds nothing are no change').toBe(0)
    use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 20)
    expect(sites()).toBe(1)
  })
})

describe('what the report states of a site\'s use through an integration', () => {
  it('reads each site\'s use against its figure, as a kind of its own, with no name and no origin', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)], [ROOT_B, undefined]])
    spend(use, ROOT_A, 120)
    spend(use, ROOT_B, 30)
    const readings = use.budgets.readings()
    expect(readings.filter((reading) => reading.kind === 'site-through-integration')).toEqual(expect.arrayContaining([
      { kind: 'site-through-integration', code: TOKENS, group: 'spend', used: 120, budget: 300, refused: 0, figure: 'set' },
      { kind: 'site-through-integration', code: TOKENS, group: 'spend', used: 30, budget: 500, refused: 0, figure: 'unasked' }
    ]))
    expect(readings.filter((reading) => reading.kind === 'site-through-integration')).toHaveLength(2)
    expect(readings.find((reading) => reading.kind === 'integration'), 'the integration\'s own reading is as it was').toEqual({ kind: 'integration', code: TOKENS, group: 'spend', used: 150, budget: 1000, refused: 0, figure: 'set' })
    expect(JSON.stringify(readings)).not.toMatch(/a\.eth|b\.eth|bisq|assistant|integration:/)
  })

  it('reads a figure the person changed, and a site whose grant is gone as one held to the share', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    spend(use, ROOT_A, 120)
    use.budgets.changeThrough(ROOT_A, TOKENS, 'spend', 90)
    const through = () => use.budgets.readings().filter((reading) => reading.kind === 'site-through-integration')
    expect(through()).toEqual([{ kind: 'site-through-integration', code: TOKENS, group: 'spend', used: 120, budget: 90, refused: 0, figure: 'set' }])
    use.revoke(ROOT_A, ASKED, 'read')
    use.revoke(ROOT_A, ASKED, 'broadcast')
    expect(through()).toEqual([{ kind: 'site-through-integration', code: TOKENS, group: 'spend', used: 120, budget: 500, refused: 0, figure: 'unasked' }])
  })

  it('reads the share of the default for a holder with no limit, and nothing for an integration whose grant has gone', () => {
    const { use } = held(NO_DAILY_LIMIT, [[ROOT_A, undefined]])
    spend(use, ROOT_A, 5)
    expect(use.budgets.readings().find((reading) => reading.kind === 'site-through-integration')).toMatchObject({ budget: DEFAULT_DAILY_BUDGET / 2, figure: 'unasked' })
    use.revoke(ASSISTANT, TOKENS, 'spend')
    expect(use.budgets.readings().find((reading) => reading.kind === 'site-through-integration')).toMatchObject({ budget: null })
  })

  it('has none for a call the integration made on its own behalf', () => {
    const { use } = held(1000, [[ROOT_A, figure(300)]])
    spend(use, undefined, 120)
    expect(use.budgets.readings().filter((reading) => reading.kind === 'site-through-integration')).toEqual([])
  })
})
