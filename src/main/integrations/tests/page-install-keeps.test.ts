// What an update a page asked for keeps of what the person made of the version it replaces: a row they switched off stays off, a budget they lowered
// stays lowered, and only a row the held version did not have starts at its default.
import { describe, expect, it } from 'vitest'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import type { BudgetHolding } from '../../../broker/use-contracts.js'
import type { IntegrationGrant } from '../../../integrations/grant-record.js'
import { describeInstall } from '../install-prompt.js'
import type { ItemAnswer, PromptItem } from '../install-prompt.js'
import type { PlannedUse } from '../planned-uses.js'
import { addAnswer, keptChoice } from '../page-install.js'
import type { KeptChoice } from '../page-install.js'

const ORIGIN = 'https://pkg.example'

const respond: PlannedUse = {
  code: 'LLM_0_1',
  optional: true,
  why: 'to answer you',
  defined: true,
  official: true,
  reachesKeys: false,
  groups: [{ id: 'respond', words: 'Ask your AI model', risk: 5, section: 'read', reach: 'sends', meterUnit: 'tokens' }],
  flags: [],
  answeredBy: [{ id: 'builtin:llm', name: 'Your model', where: 'this computer' }]
}

const item: PromptItem = {
  id: `${ORIGIN}#one`,
  name: 'One',
  type: 'network-node',
  grants: [
    { id: 'required', risk: 6, words: 'Judges every site you visit', optional: false },
    { id: 'background', risk: 6, words: 'Runs while the browser runs', optional: true }
  ],
  uses: [respond],
  titles: { LLM_0_1: 'AI model' },
  conformance: undefined
}

const content = describeInstall({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items: [item] })
const kept = (entries: Record<string, KeptChoice>): { readonly kept: ReadonlyMap<string, KeptChoice> } => ({ kept: new Map(Object.entries(entries)) })
const answered = (update?: { readonly kept: ReadonlyMap<string, KeptChoice> }): ItemAnswer => {
  const answer = addAnswer(content, update)
  if (!answer.accepted) throw new Error('not accepted')
  const [only] = answer.items
  if (only === undefined) throw new Error('no item')
  return only
}

describe('what an Add on the sheet agrees to', () => {
  it('is every required row, each optional one that starts on, and each metered row at the figure it starts at', () => {
    const one = answered()
    expect(one.grants.map((grant) => [grant.id, grant.on])).toEqual([['required', true], ['background', true]])
    expect(one.uses).toEqual([{ code: 'LLM_0_1', groups: ['respond'] }])
    // An integration's limit starts empty, which is no limit: the answer carries no budget for the row, and the row keeps reading as the default.
    expect(content.question.choices?.find((choice) => choice.amount !== undefined)?.amount?.value).toBeNull()
    expect(one.budgets).toBeUndefined()
  })

  it('leaves off a row the person switched off in the version it replaces, and a metered row with it', () => {
    const one = answered(kept({ r1: { on: false }, r2: { on: false, amount: 30_000 } }))
    expect(one.grants.map((grant) => [grant.id, grant.on])).toEqual([['required', true], ['background', false]])
    expect(one.uses).toEqual([])
    expect(one.budgets).toBeUndefined()
  })

  it('keeps a budget the person lowered, and a row switched on stays on', () => {
    const one = answered(kept({ r1: { on: true }, r2: { on: true, amount: 30_000 } }))
    expect(one.budgets).toEqual([{ code: 'LLM_0_1', group: 'respond', dailyBudget: 30_000 }])
    expect(one.grants[1]?.on).toBe(true)
  })

  it('takes a row the held version did not have at its default, beside the ones it keeps', () => {
    const one = answered(kept({ r1: { on: false } }))
    expect(one.grants[1]?.on).toBe(false)
    expect(one.uses).toEqual([{ code: 'LLM_0_1', groups: ['respond'] }])
    expect(one.budgets).toBeUndefined()
  })

  it('never lets a required row be switched off, whatever was kept', () => {
    expect(answered(kept({ r0: { on: false } })).grants[0]?.on).toBe(true)
  })

  it('takes the default for a kept figure the row does not allow', () => {
    for (const amount of [0, -5, 1.5, 2_000_000_000, null]) {
      expect(answered(kept({ r2: { on: true, amount } })).budgets, String(amount)).toBeUndefined()
    }
  })
})

describe('what the person made of a row of the version held', () => {
  const [grantRow, , useRow] = [content.rows[0], content.rows[1], content.rows[2]]
  if (grantRow === undefined || useRow === undefined) throw new Error('the question has no rows')
  const record = (over: Partial<IntegrationGrant>): IntegrationGrant => ({
    principal: 'integration:x' as IntegrationGrant['principal'], origin: ORIGIN, declarationId: 'one', type: 'network-node', scope: 'browser', grants: [], uses: [], providerOverrides: {}, declarationHash: 'h', grantedAt: 1, ...over
  })
  const holding = (budget: BudgetHolding['budget']): BudgetHolding => ({ code: 'LLM_0_1', group: 'respond', unit: 'tokens', budget, used: 0, refused: 0 })

  it('is whether the switch of a grant is on in the record', () => {
    expect(keptChoice(grantRow, record({ grants: [{ id: 'required', risk: 6, optional: false, on: true }] }), [])).toEqual({ on: true })
    expect(keptChoice(content.rows[1] as never, record({ grants: [{ id: 'background', risk: 6, optional: true, on: false }] }), [])).toEqual({ on: false })
  })

  it('is whether the group of a use is granted, and the budget held for it', () => {
    const on = record({ uses: [{ code: 'LLM_0_1', groups: ['respond'] }] })
    expect(keptChoice(useRow, on, [holding(30_000)])).toEqual({ on: true, amount: 30_000 })
    expect(keptChoice(useRow, on, [holding(NO_DAILY_LIMIT)])).toEqual({ on: true, amount: null })
    expect(keptChoice(useRow, on, [])).toEqual({ on: true })
    expect(keptChoice(useRow, record({ uses: [] }), [holding(30_000)])).toEqual({ on: false, amount: 30_000 })
  })

  it('is nothing when there is no record, or the record never held the grant', () => {
    expect(keptChoice(grantRow, undefined, [])).toBeUndefined()
    expect(keptChoice(grantRow, record({ grants: [] }), [])).toBeUndefined()
  })
})
