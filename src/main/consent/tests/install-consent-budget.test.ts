// The daily budget of a metered group in the first visit's question of a declared code: the row offers it, Grant all and Close carry the
// number the panel settled, and what is recorded is bounded to the plan and the budget bounds again. The rest of the question is
// install-consent-prompt.test.ts's.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import { codesAllowed } from '../install-consent-codes.js'

const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))
const specOf = (): { choices: Array<{ id: string, amount?: unknown }> } => askQuestion.mock.calls[0]?.[1] as { choices: Array<{ id: string, amount?: unknown }> }

const { createInstallConsentPrompt } = await import('../install-consent-prompt.js')

const ORIGIN = 'https://app.example'
const MODEL: CodeFacts = { title: 'AI model', icon: 'code-network', learns: { respond: 'what you ask it' }, answeredBy: {}, meters: { respond: 'tokens' } }
const factsOf: FactsOf = () => MODEL
const group = (id: string): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words: `words of ${id}`, risk: 3, section: 'read', alreadyGranted: false })
const PLAN: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'LLM_0_1', known: true, declined: false, groups: [group('respond'), group('models')] }] }
const prompt = () => createInstallConsentPrompt(undefined, undefined, () => false, undefined, factsOf)
const FS = manifestWith({ fs: {} })
const GRANT_ALL = { response: 0, checkboxChecked: false, clicked: true }

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the first visit\'s question of a metered declared code', () => {
  it('offers the starting budget on the metered row alone', async () => {
    askQuestion.mockResolvedValueOnce({ ...GRANT_ALL, response: 1, chosen: [] })
    await prompt()(ORIGIN, FS, ['fs'], undefined, PLAN)
    expect(specOf().choices.map((choice) => [choice.id, choice.amount !== undefined])).toEqual([['fs', false], ['use0', true], ['use1', false]])
  })

  it('answers Grant all with the number the panel settled, beside its group', async () => {
    askQuestion.mockResolvedValueOnce({ ...GRANT_ALL, amounts: { use0: 25_000 } })
    expect(await prompt()(ORIGIN, FS, ['fs'], undefined, PLAN)).toEqual({ capabilities: ['fs'], codes: [{ code: 'LLM_0_1', groups: ['respond', 'models'], budgets: { respond: 25_000 } }] })
  })

  it('carries no number for a row Close leaves off', async () => {
    askQuestion.mockResolvedValueOnce({ ...GRANT_ALL, response: 1, chosen: ['use1'], amounts: { use0: 25_000 } })
    expect(await prompt()(ORIGIN, FS, ['fs'], undefined, PLAN)).toEqual({ capabilities: [], codes: [{ code: 'LLM_0_1', groups: ['models'] }] })
  })

  it('refuses the whole answer for a number that is no budget', async () => {
    askQuestion.mockResolvedValueOnce({ ...GRANT_ALL, amounts: { use0: 0 } })
    await expect(prompt()(ORIGIN, FS, ['fs'], undefined, PLAN)).rejects.toMatchObject({ code: 'closed' })
  })
})

describe('codesAllowed with a budget', () => {
  it('keeps the budget of a group that is allowed, and drops that of a group the plan did not offer or that is already granted', () => {
    const plan: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'LLM_0_1', known: true, declined: false, groups: [group('respond'), { ...group('models'), alreadyGranted: true }] }] }
    const answered = [{ code: 'LLM_0_1', groups: ['respond', 'models', 'other'], budgets: { respond: 5000, models: 7, other: 9 } }]
    expect(codesAllowed(plan, answered)).toEqual([{ code: 'LLM_0_1', groups: ['respond'], budgets: { respond: 5000 } }])
  })

  it('adds no budgets member to a group that carries none', () => {
    expect(codesAllowed(PLAN, [{ code: 'LLM_0_1', groups: ['respond'] }])).toEqual([{ code: 'LLM_0_1', groups: ['respond'] }])
  })
})
