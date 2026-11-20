// The change a raise makes goes through the setters the Settings page uses, over the real broker half: the site's own limit through `budgetSettings`, its figure
// through an integration through `throughSettings`. So a number Settings would refuse is refused here, and what Settings shows afterwards is the new figure.
import { describe, expect, it } from 'vitest'
import { createUseCapability } from '../../../../broker/capabilities/use.js'
import { CodeGrantLedger } from '../../../../broker/grants/code-grant-ledger.js'
import { MeterLedger } from '../../../../broker/grants/meter-ledger.js'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import type { CodeGrantAnswer } from '../../../../broker/use-contracts.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import type { StandardModule } from '../../../../standards/module-format.js'
import { meteredModuleJson, moduleJson } from '../../../../standards/tests/module-fixture.js'
import { budgetSettings, throughSettings } from '../../budget-rows.js'
import { createSiteLimitQuestions } from '../site-limit-question.js'
import { LIMIT_ROW, RAISE_LIMIT } from '../site-limit-words.js'

const CODE = 'TOKENS_0_1@tokens.eth'
const ASKED = 'BTC_NET_0_1'
const SITE = 'https://bisq.eth'
const ROOT = 'https://a.eth'
const ASSISTANT = integrationPrincipal(SITE, 'assistant') ?? ''
const never = new AbortController().signal

function rig () {
  const meter = new MeterLedger({ now: () => 1000 })
  const registry = createStandardRegistry([meteredModuleJson() as StandardModule, moduleJson() as StandardModule])
  const grants = new CodeGrantLedger({ now: () => 1000, onForget: (principal) => { meter.forget(principal) } })
  const use = createUseCapability({ ledger: grants, standards: registry, now: () => 1000, canonical: (origin) => origin, meter })
  const tokens = (budget: number): CodeGrantAnswer => ({ decision: 'remembered', groups: [{ code: CODE, groups: ['spend'], budgets: { spend: budget } }] })
  use.grant(SITE, use.plan(SITE, [CODE]), tokens(100))
  use.grantPrincipal(ASSISTANT, use.plan(SITE, [CODE]), tokens(1000), { askedAtInstall: true })
  use.grant(ROOT, use.plan(ROOT, [ASKED]), { decision: 'remembered', groups: [{ code: ASKED, groups: ['read'], through: { read: { code: CODE, group: 'spend', dailyBudget: 50 } } }] })
  const broker = { use }
  const own = budgetSettings(() => broker, () => 'Tokens')
  const through = throughSettings(() => broker, () => 'Tokens', () => [{ principal: ASSISTANT, name: 'Summary desk' }])
  const answers: Array<number | null> = []
  const questions = createSiteLimitQuestions({
    ask: async () => ({ response: RAISE_LIMIT, checkboxChecked: false, clicked: true, amounts: { [LIMIT_ROW]: answers.shift() ?? null } }),
    changeOwn: own.set,
    changeThrough: through.set,
    metered: () => ({ title: 'Tokens', words: 'Spend tokens', unit: 'tokens' }),
    isWeb3site: () => true,
    integrationNamed: () => 'Summary desk',
    openSettings: () => {},
    now: () => 1000
  })
  return { use, own, through, questions, answers }
}

describe('a raise, applied through the setters Settings uses', () => {
  it('moves a site\'s own limit, which Settings then shows, lets the refused call open its budget, and counts as a budget the person set', async () => {
    const { use, own, questions, answers } = rig()
    use.budgets.open(SITE, CODE, 'spend').count(100)
    const spent = use.budgets.spent(SITE, CODE, 'spend')
    expect(spent).toBeDefined()
    const setBefore = use.budgets.changes().find((row) => row.kind === 'site')?.changes ?? 0
    answers.push(900)
    expect(await questions.ask({ spent: spent as never, caller: SITE, sender: 1, signal: never })).toBe(true)
    expect(own.rowsFor(SITE).map((row) => row.budget)).toEqual([900])
    expect(() => use.budgets.open(SITE, CODE, 'spend')).not.toThrow()
    expect(use.budgets.changes().find((row) => row.kind === 'site')?.changes).toBe(setBefore + 1)
  })

  it('moves a site\'s figure through an integration, which Settings\' lines for the site then show', async () => {
    const { use, through, questions, answers } = rig()
    use.budgets.open(ASSISTANT, CODE, 'spend', ROOT).count(50)
    const spent = use.budgets.spent(ASSISTANT, CODE, 'spend', ROOT)
    expect(spent).toMatchObject({ kind: 'through', budget: 50 })
    answers.push(400)
    expect(await questions.ask({ spent: spent as never, caller: ASSISTANT, sender: 1, signal: never })).toBe(true)
    expect(through.rowsFor(ROOT).map((row) => row.budget)).toEqual([400])
    expect(() => use.budgets.open(ASSISTANT, CODE, 'spend', ROOT)).not.toThrow()
  })

  it('is refused for a site Settings has no row for, so a raise cannot put a limit on a group nothing holds for the site', async () => {
    const { use, questions, answers } = rig()
    use.budgets.open(SITE, CODE, 'spend').count(100)
    answers.push(900)
    const spent = { ...(use.budgets.spent(SITE, CODE, 'spend') as object), site: 'https://nobody.eth' }
    expect(await questions.ask({ spent: spent as never, caller: SITE, sender: 1, signal: never })).toBe(false)
    expect(use.budgets.holdings(SITE).map((row) => row.budget)).toEqual([100])
  })
})
