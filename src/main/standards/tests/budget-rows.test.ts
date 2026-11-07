import { describe, expect, it, vi } from 'vitest'
import { MAX_DAILY_BUDGET, MIN_DAILY_BUDGET } from '../../../broker/grants/code-grant-storage.js'
import type { BudgetHolding } from '../../../broker/use-contracts.js'
import { budgetChangeOf, budgetRowsOf, budgetSettings } from '../budget-rows.js'

const HOLDING: BudgetHolding = { code: 'LLM_0_1', group: 'respond', unit: 'tokens', budget: 200_000, used: 12_000, refused: 0 }

describe('budgetRowsOf', () => {
  it('words the row for a person: the module and group, the day so far, and what follows the box', () => {
    expect(budgetRowsOf([HOLDING], () => 'AI model')).toEqual([{
      code: 'LLM_0_1',
      group: 'respond',
      words: 'AI model (respond)',
      unit: 'tokens',
      budget: 200_000,
      used: 12_000,
      refused: 0,
      usage: '12,000 of 200,000 tokens used today',
      after: 'tokens a day',
      min: MIN_DAILY_BUDGET,
      max: MAX_DAILY_BUDGET
    }])
  })

  it('says the calls refused only when there were some', () => {
    const [none] = budgetRowsOf([HOLDING], () => 'AI model')
    const [some] = budgetRowsOf([{ ...HOLDING, used: 200_000, refused: 3 }], () => 'AI model')
    expect(none).not.toHaveProperty('refusedWords')
    expect(some?.refusedWords).toBe('3 calls refused today for the limit')
  })

  it('names the code for a module this browser no longer describes', () => {
    expect(budgetRowsOf([HOLDING], () => undefined)[0]?.words).toBe('LLM_0_1 (respond)')
  })
})

describe('budgetChangeOf', () => {
  const ask = { code: 'LLM_0_1', group: 'respond', dailyBudget: 5000 }

  it('takes a standard code, a group name and a whole number inside the bounds', () => {
    expect(budgetChangeOf(ask)).toEqual(ask)
    expect(budgetChangeOf({ ...ask, code: 'METER_0_1@meters.eth' })).toMatchObject({ code: 'METER_0_1@meters.eth' })
    expect(budgetChangeOf({ ...ask, dailyBudget: MIN_DAILY_BUDGET })).not.toBeNull()
    expect(budgetChangeOf({ ...ask, dailyBudget: MAX_DAILY_BUDGET })).not.toBeNull()
  })

  it.each([
    ['a budget of zero', { dailyBudget: 0 }],
    ['a negative budget', { dailyBudget: -1 }],
    ['a fraction', { dailyBudget: 1.5 }],
    ['a budget over the ceiling', { dailyBudget: MAX_DAILY_BUDGET + 1 }],
    ['text for the budget', { dailyBudget: '5000' }],
    ['no budget', { dailyBudget: undefined }],
    ['not a number', { dailyBudget: Number.NaN }],
    ['infinity', { dailyBudget: Number.POSITIVE_INFINITY }],
    ['a code that is not a standard code', { code: 'not a code' }],
    ['no code', { code: undefined }],
    ['a code that is not text', { code: 5 }],
    ['a group that is not a group name', { group: 'Respond Now!' }],
    ['no group', { group: undefined }]
  ])('refuses %s', (_name, over) => {
    expect(budgetChangeOf({ ...ask, ...over })).toBeNull()
  })
})

describe('budgetSettings', () => {
  const broker = (budgets: Record<string, unknown>) => () => ({ use: { budgets } }) as never

  it('reads a holder\'s rows from the broker and changes a budget through it', () => {
    const holdings = vi.fn(() => [HOLDING])
    const change = vi.fn(() => true)
    const settings = budgetSettings(broker({ holdings, change }), () => 'AI model')
    expect(settings.rowsFor('https://chat.eth')).toHaveLength(1)
    expect(holdings).toHaveBeenCalledWith('https://chat.eth')
    expect(settings.set('https://chat.eth', { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 })).toBe(true)
    expect(change).toHaveBeenCalledWith('https://chat.eth', 'LLM_0_1', 'respond', 9000)
  })

  it('has no rows and changes nothing before the broker is published, and no rows when the broker cannot say', () => {
    const early = budgetSettings(() => undefined, () => 'AI model')
    expect(early.rowsFor('https://chat.eth')).toEqual([])
    expect(early.set('https://chat.eth', { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 })).toBe(false)
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(budgetSettings(broker({ holdings: () => { throw new Error('boom') } }), () => 'x').rowsFor('https://chat.eth')).toEqual([])
    quiet.mockRestore()
  })
})
