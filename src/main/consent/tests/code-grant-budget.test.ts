// The daily budget a question of a metered group carries: the row says it in the meter's unit, the panel settles it, and the answer
// names it. The words of the other rows are code-grant-words.test.ts's; the plumbing of the buttons is code-grant-prompt.test.ts's.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import { describeCodeGrant, describeDeclaredCodes } from '../code-grant-words.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'

const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://chat.eth'
const MODEL: CodeFacts = { title: 'AI model', icon: 'code-network', learns: { respond: 'what you ask it' }, answeredBy: {}, meters: { respond: 'tokens' } }
const factsOf: FactsOf = () => MODEL
const group = (id: string): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words: `words of ${id}`, risk: 3, section: 'read', alreadyGranted: false })
const plan = (...ids: string[]): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code: 'LLM_0_1', known: true, declined: false, groups: ids.map(group) }] })
const caller = (): CodeGrantCaller => ({ window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) })
const NO_SOFTENING = { enabled: false, firstPriorityLevel4: false, anyWarning: false }
const pressed = (response: number, chosen: string[], amounts?: Record<string, number>): QuestionResult => ({ response, checkboxChecked: false, clicked: true, chosen, ...(amounts === undefined ? {} : { amounts }) })
const specOf = (): QuestionSpec => askQuestion.mock.calls[0]?.[1] as QuestionSpec

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the row of a metered group', () => {
  it('carries the starting budget as a number to change, in the unit the meter counts, and says which rows are budgeted', () => {
    const content = describeCodeGrant(ORIGIN, plan('respond', 'models'), factsOf, NO_SOFTENING, 'site')
    const metered = content.choices.findIndex((choice) => choice.message === 'words of respond')
    expect(content.choices[metered]?.amount).toEqual({ value: 200_000, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day' })
    expect(content.rows[metered]).toMatchObject({ code: 'LLM_0_1', group: 'respond', budgeted: true })
  })

  it('is plain for a group the meter does not cover, and for a question asked with no holder', () => {
    const plain: FactsOf = () => ({ ...MODEL, meters: {} })
    expect(describeCodeGrant(ORIGIN, plan('respond'), plain, NO_SOFTENING, 'site').choices[0]).not.toHaveProperty('amount')
    expect(describeCodeGrant(ORIGIN, plan('respond'), factsOf, NO_SOFTENING).choices[0]).not.toHaveProperty('amount')
    expect(describeCodeGrant(ORIGIN, plan('respond'), factsOf, NO_SOFTENING).rows[0]).not.toHaveProperty('budgeted')
  })

  it('is drawn in the first visit\'s question of a declared code, off, with the same number', () => {
    const [row] = describeDeclaredCodes(plan('respond'), factsOf, NO_SOFTENING, 5)
    expect(row?.choice.amount).toMatchObject({ value: 200_000, after: 'tokens a day' })
    expect(row?.choice.on).toBeUndefined()
  })
})

describe('the answer to the question of a metered group', () => {
  const answerWith = async (result: QuestionResult, ids = ['respond', 'models']) => {
    askQuestion.mockResolvedValueOnce(result)
    return await createCodeGrantPrompt({ factsOf })(ORIGIN, plan(...ids), caller(), new AbortController().signal)
  }
  const respondRow = async (): Promise<string> => {
    askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false, clicked: true })
    await createCodeGrantPrompt({ factsOf })(ORIGIN, plan('respond', 'models'), caller(), new AbortController().signal)
    const at = specOf().choices?.findIndex((choice) => choice.amount !== undefined) ?? -1
    askQuestion.mockReset()
    return `r${String(at)}`
  }

  it('names the number the person settled, beside the group it is for', async () => {
    const row = await respondRow()
    const answer = await answerWith(pressed(2, ['r0', 'r1'], { [row]: 50_000 }))
    expect(answer).toMatchObject({ decision: 'remembered' })
    expect(answer.groups).toEqual([{ code: 'LLM_0_1', groups: expect.arrayContaining(['respond', 'models']) as string[], budgets: { respond: 50_000 } }])
  })

  it('names no number for a metered group the person switched off, nor for a group that is not metered', async () => {
    const row = await respondRow()
    const only = await answerWith(pressed(1, ['r0', 'r1'].filter((id) => id !== row), { [row]: 50_000 }))
    expect(only.groups).toEqual([{ code: 'LLM_0_1', groups: ['models'] }])
  })

  it.each([0, -3, 2.5, 1_000_000_001, Number.NaN])('refuses the whole answer for a number of %j, which the panel never sends, and records nothing', async (value) => {
    const row = await respondRow()
    await expect(answerWith(pressed(2, ['r0', 'r1'], { [row]: value }))).rejects.toMatchObject({ code: 'closed' })
  })

  it('leaves the budget to the browser\'s default when the answer carries no number', async () => {
    const answer = await answerWith(pressed(2, ['r0', 'r1']))
    expect(answer.groups.every((entry) => entry.budgets === undefined)).toBe(true)
  })
})
