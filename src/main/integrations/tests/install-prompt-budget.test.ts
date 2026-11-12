// The daily budget of a metered group in an integration's install question: the row offers it in the meter's unit, the answer names the
// number the panel settled, and `answerOf` hands it to the ledger beside its group. The rest of the question is install-prompt.test.ts's.
import { describe, expect, it } from 'vitest'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import type { QuestionResult } from '../../shell/question/question-spec.js'
import { answerOf } from '../code-grant-plan.js'
import { ADD_TO_BROWSER, describeInstall, readInstallAnswer } from '../install-prompt.js'
import type { PromptItem } from '../install-prompt.js'
import type { PlannedUse } from '../planned-uses.js'

const ORIGIN = 'https://model.example'
const respond: PlannedUse = {
  code: 'LLM_0_1',
  optional: false,
  why: 'to answer you',
  defined: true,
  official: true,
  reachesKeys: false,
  groups: [
    { id: 'respond', words: 'Ask your AI model', risk: 5, section: 'read', reach: 'sends', meterUnit: 'tokens' },
    { id: 'models', words: 'List your AI models', risk: 2, section: 'read', reach: 'free' }
  ],
  flags: [],
  answeredBy: [{ id: 'builtin:llm', name: 'Your model', where: 'this computer' }]
}
const item = (type: PromptItem['type'], uses: readonly PlannedUse[] = [respond], builtIn = false): PromptItem => ({ id: `${ORIGIN}#one`, name: 'One', type, grants: [], uses, titles: { LLM_0_1: 'AI model' }, conformance: undefined, ...(builtIn ? { builtIn: true as const } : {}) })
const model = (items: readonly PromptItem[]) => ({ origin: ORIGIN, score: { level: undefined, badge: undefined }, items })
const pressed = (amounts?: Record<string, number | null>, chosen?: string[]): QuestionResult => ({ response: ADD_TO_BROWSER, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }), ...(amounts === undefined ? {} : { amounts }) })

describe('the install question of a metered group', () => {
  it('offers the starting budget on the metered row alone, in the meter\'s unit', () => {
    const { question } = describeInstall(model([item('network-node')]))
    expect(question.choices?.map((choice) => choice.amount)).toEqual([{ value: 200_000, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day' }, undefined])
  })

  it('starts an AI agent a site offers at the default, as any integration', () => {
    expect(describeInstall(model([item('ai-agent')])).question.choices?.[0]?.amount).toEqual({ value: 200_000, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day' })
  })

  it('starts the AI agent that comes with the browser empty, with words that say empty is no limit', () => {
    expect(describeInstall(model([item('ai-agent', [respond], true)])).question.choices?.[0]?.amount).toEqual({ value: null, min: 1, max: 1_000_000_000, before: 'Up to', after: 'tokens a day (empty means no limit)', emptyWords: 'No limit' })
  })

  it('offers no number for a group the meter does not cover', () => {
    const plain = { ...respond, groups: respond.groups.map(({ meterUnit: _unit, ...rest }) => rest) }
    expect(describeInstall(model([item('network-node', [plain])])).question.choices?.every((choice) => choice.amount === undefined)).toBe(true)
  })

  it('answers with the number the panel settled, which answerOf gives the ledger beside its group', () => {
    const content = describeInstall(model([item('network-node')]))
    const answered = readInstallAnswer(content, pressed({ r0: 30_000 }))
    expect(answered).toMatchObject({ accepted: true, items: [{ uses: [{ code: 'LLM_0_1', groups: ['respond', 'models'] }], budgets: [{ code: 'LLM_0_1', group: 'respond', dailyBudget: 30_000 }] }] })
    if (!answered.accepted) throw new Error('not accepted')
    expect(answerOf(answered.items[0] as never)).toEqual({ decision: 'remembered', groups: [{ code: 'LLM_0_1', groups: ['respond', 'models'], budgets: { respond: 30_000 } }] })
  })

  it('records nothing for a number that is no budget: the integration is not added', () => {
    const content = describeInstall(model([item('network-node')]))
    for (const value of [0, -1, 1.5, 1_000_000_001]) expect(readInstallAnswer(content, pressed({ r0: value }))).toEqual({ accepted: false })
  })

  it('leaves the budget to the ledger\'s default when the answer carries no number, and names none without a press of Add', () => {
    const content = describeInstall(model([item('network-node')]))
    const answered = readInstallAnswer(content, pressed())
    expect(answered).toMatchObject({ accepted: true })
    if (answered.accepted) expect(answerOf(answered.items[0] as never).groups.every((entry) => entry.budgets === undefined)).toBe(true)
    expect(readInstallAnswer(content, { response: 0, checkboxChecked: false, clicked: true, amounts: { r0: 5 } })).toEqual({ accepted: false })
  })
})

describe('an empty box in the install question', () => {
  const builtIn = (): ReturnType<typeof describeInstall> => describeInstall(model([item('ai-agent', [respond], true)]))
  const budgetsOf = (answered: ReturnType<typeof readInstallAnswer>): unknown => answered.accepted ? answered.items[0]?.budgets : undefined

  it('is no limit for the built-in agent, whether the panel sends it empty or sends nothing', () => {
    expect(budgetsOf(readInstallAnswer(builtIn(), pressed({ r0: null })))).toEqual([{ code: 'LLM_0_1', group: 'respond', dailyBudget: NO_DAILY_LIMIT }])
    expect(budgetsOf(readInstallAnswer(builtIn(), pressed()))).toEqual([{ code: 'LLM_0_1', group: 'respond', dailyBudget: NO_DAILY_LIMIT }])
    const answered = readInstallAnswer(builtIn(), pressed({ r0: null }))
    if (!answered.accepted) throw new Error('not accepted')
    expect(answerOf(answered.items[0] as never)).toEqual({ decision: 'remembered', groups: [{ code: 'LLM_0_1', groups: ['respond', 'models'], budgets: { respond: NO_DAILY_LIMIT } }] })
  })

  it('is the number the person typed when there is one', () => {
    expect(budgetsOf(readInstallAnswer(builtIn(), pressed({ r0: 40_000 })))).toEqual([{ code: 'LLM_0_1', group: 'respond', dailyBudget: 40_000 }])
  })

  it('is refused anywhere else, so the integration is not added', () => {
    for (const type of ['network-node', 'ai-agent'] as const) {
      expect(readInstallAnswer(describeInstall(model([item(type)])), pressed({ r0: null })), type).toEqual({ accepted: false })
    }
  })

  it('is refused for an agent a site offers that claims nothing built in', () => {
    const site = describeInstall(model([item('ai-agent')]))
    expect(readInstallAnswer(site, pressed({ r0: null }))).toEqual({ accepted: false })
    expect(budgetsOf(readInstallAnswer(site, pressed()))).toBeUndefined()
  })
})

