import { describe, expect, it, vi } from 'vitest'
import { MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import type { BudgetHolding, BudgetThrough } from '../../../broker/use-contracts.js'
import { budgetChangeOf, budgetRowsOf, budgetSettings, throughChangeOf, throughRowsOf, throughSettings } from '../budget-rows.js'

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

  it('states no limit in words, and gives the box nothing to hold, whether or not the holder may clear it', () => {
    const none: BudgetHolding = { ...HOLDING, budget: NO_DAILY_LIMIT }
    const [capped] = budgetRowsOf([none], () => 'AI model')
    expect(capped).toMatchObject({ budget: null, used: 12_000, usage: '12,000 tokens used today (no limit)', after: 'tokens a day' })
    expect(capped).not.toHaveProperty('emptyWords')
    const [clearable] = budgetRowsOf([none], () => 'AI model', true)
    expect(clearable).toMatchObject({ budget: null, usage: '12,000 tokens used today (no limit)', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' })
  })

  it('says what an empty box means on a row of a holder that may have no limit, with a number as well as without one', () => {
    const [row] = budgetRowsOf([HOLDING], () => 'AI model', true)
    expect(row).toMatchObject({ budget: 200_000, usage: '12,000 of 200,000 tokens used today', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' })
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

describe('budgetChangeOf with no limit', () => {
  const ask = { code: 'LLM_0_1', group: 'respond', dailyBudget: null }

  it('reads an empty budget as no limit, and nothing else as it', () => {
    expect(budgetChangeOf(ask)).toEqual({ code: 'LLM_0_1', group: 'respond', dailyBudget: NO_DAILY_LIMIT })
    for (const dailyBudget of ['no limit', 'none', '', 'null', undefined, false, 0, {}, []]) expect(budgetChangeOf({ ...ask, dailyBudget }), String(dailyBudget)).toBeNull()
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

  it('clears a budget only for an integration, which may have no limit, and for no other holder', () => {
    const change = vi.fn(() => true)
    const settings = budgetSettings(broker({ holdings: () => [HOLDING], change }), () => 'AI model')
    const none = { code: 'LLM_0_1', group: 'respond', dailyBudget: NO_DAILY_LIMIT } as const
    expect(settings.set('https://chat.eth', none)).toBe(false)
    expect(change).not.toHaveBeenCalled()
    expect(settings.set('integration:https://agent.example#agent', none)).toBe(true)
    expect(change).toHaveBeenCalledWith('integration:https://agent.example#agent', 'LLM_0_1', 'respond', NO_DAILY_LIMIT)
    expect(settings.set('https://chat.eth', { ...none, dailyBudget: 9000 })).toBe(true)
  })

  it('offers an empty box only on the rows of an integration, which may have no limit', () => {
    const settings = budgetSettings(broker({ holdings: () => [HOLDING] }), () => 'AI model')
    expect(settings.rowsFor('integration:https://agent.example#agent')[0]).toMatchObject({ emptyWords: 'No limit' })
    expect(settings.rowsFor('integration:https://other.example#tool')[0]).toMatchObject({ emptyWords: 'No limit' })
    expect(settings.rowsFor('https://chat.eth')[0]).not.toHaveProperty('emptyWords')
    expect(settings.rowsFor(`chrome-extension://${'a'.repeat(32)}`)[0]).not.toHaveProperty('emptyWords')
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

const THROUGH: BudgetThrough = { code: 'LLM_0_1', group: 'respond', unit: 'tokens', used: 12_000, budget: 50_000, set: true, holderBudget: 200_000 }
const line = (over: Partial<BudgetThrough> = {}, name = 'Summary desk') => ({ name, through: { ...THROUGH, ...over } })

describe('throughRowsOf', () => {
  it('words the line for a person: the module and group through the integration by its name, the day so far against the figure, and the box', () => {
    expect(throughRowsOf([line()], () => 'AI model')).toEqual([{
      code: 'LLM_0_1',
      group: 'respond',
      words: 'AI model (respond) through Summary desk',
      unit: 'tokens',
      budget: 50_000,
      used: 12_000,
      refused: 0,
      usage: '12,000 of 50,000 tokens used today',
      after: 'tokens a day',
      min: MIN_DAILY_BUDGET,
      max: MAX_DAILY_BUDGET
    }])
  })

  it('says, for a figure nobody set, that the person set none and what the site is held to, and says nothing of the kind for one they set', () => {
    const [unset] = throughRowsOf([line({ set: false, budget: 100_000 })], () => 'AI model')
    expect(unset).toMatchObject({ budget: 100_000, usage: '12,000 of 100,000 tokens used today', note: 'You have not set a limit for this site: it is held to half of the integration\'s daily limit.' })
    const [free] = throughRowsOf([line({ set: false, budget: 100_000, holderBudget: NO_DAILY_LIMIT })], () => 'AI model')
    expect(free?.note).toMatch(/the integration has none/)
    expect(throughRowsOf([line()], () => 'AI model')[0]).not.toHaveProperty('note')
  })

  it('never has a box that can be cleared: a site through an integration is always capped', () => {
    const [row] = throughRowsOf([line()], () => 'AI model')
    expect(row).not.toHaveProperty('emptyWords')
    expect(row?.budget).toBeTypeOf('number')
  })

  it('cuts a long name as the question\'s words do, and keeps it from the code, the group and the id', () => {
    const long = 'A very long name of an integration that its site chose and that does not fit'
    const [row] = throughRowsOf([line({}, long)], () => 'AI model')
    expect(row?.words.endsWith('\u2026')).toBe(true)
    expect(row?.words.startsWith('AI model (respond) through A very long name')).toBe(true)
    expect([...row?.words ?? ''].length).toBeLessThan(80)
  })

  it('keeps the lines in the order given, one for each integration and group, and names the code for a module this browser no longer describes', () => {
    const rows = throughRowsOf([line({}, 'First'), line({ group: 'other' }, 'First'), line({}, 'Second')], () => undefined)
    expect(rows.map((row) => row.words)).toEqual(['LLM_0_1 (respond) through First', 'LLM_0_1 (other) through First', 'LLM_0_1 (respond) through Second'])
  })
})

describe('throughChangeOf', () => {
  const ask = { code: 'LLM_0_1', group: 'respond', dailyBudget: 5000 }

  it('takes a standard code, a group name and a whole number inside the bounds', () => {
    expect(throughChangeOf(ask)).toEqual(ask)
    expect(throughChangeOf({ ...ask, dailyBudget: MIN_DAILY_BUDGET })).not.toBeNull()
    expect(throughChangeOf({ ...ask, dailyBudget: MAX_DAILY_BUDGET })).not.toBeNull()
  })

  it('refuses no limit in every form, because a site through an integration is always capped', () => {
    for (const dailyBudget of [null, 'no limit', NO_DAILY_LIMIT, '', 'none', undefined, false, 0, {}, []]) expect(throughChangeOf({ ...ask, dailyBudget }), String(dailyBudget)).toBeNull()
  })

  it.each([
    ['a negative budget', { dailyBudget: -1 }],
    ['a fraction', { dailyBudget: 1.5 }],
    ['a budget over the ceiling', { dailyBudget: MAX_DAILY_BUDGET + 1 }],
    ['text for the budget', { dailyBudget: '5000' }],
    ['not a number', { dailyBudget: Number.NaN }],
    ['infinity', { dailyBudget: Number.POSITIVE_INFINITY }],
    ['a code that is not a standard code', { code: 'not a code' }],
    ['no code', { code: undefined }],
    ['a group that is not a group name', { group: 'Respond Now!' }],
    ['no group', { group: undefined }]
  ])('refuses %s', (_name, over) => {
    expect(throughChangeOf({ ...ask, ...over })).toBeNull()
  })

  it('reads only the code, the group and the number: a request that names an integration or a site names neither to the broker', () => {
    expect(throughChangeOf({ ...ask, integration: 'integration:https://x.eth#a', origin: 'https://x.eth' } as never)).toEqual(ask)
  })
})

describe('throughSettings', () => {
  const SITE = 'https://chat.eth'
  const DESK = 'integration:https://desk.eth#desk'
  const broker = (budgets: Record<string, unknown>) => () => ({ use: { budgets } }) as never
  const answerers = (site: string) => site === SITE ? [{ principal: DESK, name: 'Summary desk' }] : []

  it('reads the lines of the integrations that answer the site from the broker, and words them without the principal', () => {
    const through = vi.fn(() => [THROUGH])
    const rows = throughSettings(broker({ through }), () => 'AI model', answerers).rowsFor(SITE)
    expect(through).toHaveBeenCalledWith(SITE, DESK)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.words).toBe('AI model (respond) through Summary desk')
    expect(JSON.stringify(rows)).not.toMatch(/integration:|desk\.eth/)
  })

  it('has no lines for a site no integration answers for, and none before the broker is published or when it cannot say', () => {
    const through = vi.fn(() => [THROUGH])
    expect(throughSettings(broker({ through }), () => 'x', answerers).rowsFor('https://other.eth')).toEqual([])
    expect(through).not.toHaveBeenCalled()
    expect(throughSettings(() => undefined, () => 'x', answerers).rowsFor(SITE)).toEqual([])
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(throughSettings(broker({ through: () => { throw new Error('boom') } }), () => 'x', answerers).rowsFor(SITE)).toEqual([])
    expect(throughSettings(broker({ through: vi.fn() }), () => 'x', () => { throw new Error('boom') }).rowsFor(SITE)).toEqual([])
    quiet.mockRestore()
  })

  it('changes the figure through the broker for a group a line is drawn for, and only for one', () => {
    const changeThrough = vi.fn(() => true)
    const settings = throughSettings(broker({ through: () => [THROUGH], changeThrough }), () => 'AI model', answerers)
    expect(settings.set(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 })).toBe(true)
    expect(changeThrough).toHaveBeenCalledWith(SITE, 'LLM_0_1', 'respond', 9000)
    changeThrough.mockClear()
    expect(settings.set(SITE, { code: 'LLM_0_1', group: 'other', dailyBudget: 9000 }), 'a metered group no line is drawn for').toBe(false)
    expect(settings.set('https://other.eth', { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 }), 'a site no integration answers for').toBe(false)
    expect(changeThrough).not.toHaveBeenCalled()
  })

  it('changes nothing before the broker is published, and says what the broker said when it refuses', () => {
    expect(throughSettings(() => undefined, () => 'x', answerers).set(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 })).toBe(false)
    const refusing = throughSettings(broker({ through: () => [THROUGH], changeThrough: () => false }), () => 'x', answerers)
    expect(refusing.set(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 9000 })).toBe(false)
  })
})
