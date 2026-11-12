// The figure a site's question asks for what it may use through the integration that answers a group: the row says it in the unit the
// integration spends, beside the integration's name, and the answer names it apart from the row's own budget. The facts that find the
// integration are code-grant-facts.test.ts's pattern; the metered group's own box is code-grant-budget.test.ts's.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { NO_DAILY_LIMIT } from '../../../broker/grants/code-grant-storage.js'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import type { BudgetHolding, CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import { createStandardsService } from '../../standards/standards-service.js'
import type { CodeProvider } from '../../standards/standard-router.js'
import { codeFactsOf } from '../code-grant-facts.js'
import type { CodeFacts, FactsOf, ThroughFact } from '../code-grant-words.js'
import { describeCodeGrant, describeDeclaredCodes } from '../code-grant-words.js'
import { codesAllowed } from '../install-consent-codes.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'

const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://chat.eth'
const TOKENS = 'TOKENS_0_1@tokens.eth'
const NAME = 'Summary helper'
const via = (over: Partial<ThroughFact> = {}): ThroughFact => ({ code: TOKENS, group: 'spend', unit: 'tokens', holderBudget: 200_000, name: NAME, ...over })
const ASKED: CodeFacts = { title: 'Summaries', icon: 'code-network', learns: { relay: 'the text' }, answeredBy: {}, meters: {}, through: { relay: via() } }
const factsOf = (facts: CodeFacts = ASKED): FactsOf => () => facts
const group = (id: string): CodeGrantPlan['codes'][number]['groups'][number] => ({ id, words: `words of ${id}`, risk: 3, section: 'read', alreadyGranted: false })
const plan = (...ids: string[]): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code: 'RELAY_0_1', known: true, declined: false, groups: ids.map(group) }] })
const caller = (): CodeGrantCaller => ({ window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) })
const NO_SOFTENING = { enabled: false, firstPriorityLevel4: false, anyWarning: false }
const pressed = (response: number, chosen: string[], amounts?: Record<string, number>): QuestionResult => ({ response, checkboxChecked: false, clicked: true, chosen, ...(amounts === undefined ? {} : { amounts }) })
const specOf = (): QuestionSpec => askQuestion.mock.calls[0]?.[1] as QuestionSpec

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the row of a group an integration answers by spending a metered group', () => {
  it('carries a number to change, in the unit the integration spends and beside its name, and says which row it is for', () => {
    const content = describeCodeGrant(ORIGIN, plan('relay', 'plain'), factsOf(), NO_SOFTENING, 'site')
    const at = content.rows.findIndex((row) => row.group === 'relay')
    expect(content.choices[at]?.amount).toEqual({ value: 100_000, min: 1, max: 1_000_000_000, before: 'Up to', after: `tokens a day through ${NAME}` })
    expect(content.rows[at]).toEqual({ code: 'RELAY_0_1', group: 'relay', through: { code: TOKENS, group: 'spend' } })
    expect(content.choices.find((choice) => choice.message === 'words of plain')).not.toHaveProperty('amount')
  })

  it('starts from what a site not asked is held to: half of the integration\'s budget, or half of the default when it has no limit', () => {
    for (const [holderBudget, start] of [[1000, 500], [3, 1], [1, 1], [NO_DAILY_LIMIT, 100_000]] as const) {
      const facts: CodeFacts = { ...ASKED, through: { relay: via({ holderBudget }) } }
      expect(describeCodeGrant(ORIGIN, plan('relay'), factsOf(facts), NO_SOFTENING, 'site').choices[0]?.amount?.value, String(holderBudget)).toBe(start)
    }
  })

  it('names the integration by the name it is installed under, cut to fit the words, and never by an id', () => {
    const principal = integrationPrincipal(ORIGIN, 'assistant') ?? ''
    const long = 'A very long name of an integration that its site chose and that does not fit'
    for (const name of [NAME, long]) {
      const facts: CodeFacts = { ...ASKED, through: { relay: via({ name }) } }
      const after = describeCodeGrant(ORIGIN, plan('relay'), factsOf(facts), NO_SOFTENING, 'site').choices[0]?.amount?.after ?? ''
      expect([...after].length, name).toBeLessThanOrEqual(40)
      expect(after.startsWith('tokens a day through '), name).toBe(true)
      expect(after.includes(principal) || after.includes('integration:'), name).toBe(false)
    }
    const cut = describeCodeGrant(ORIGIN, plan('relay'), factsOf({ ...ASKED, through: { relay: via({ name: long }) } }), NO_SOFTENING, 'site').choices[0]?.amount?.after ?? ''
    expect(cut.endsWith('…'), 'a name that does not fit says so').toBe(true)
  })

  it('is not drawn for a group that is itself metered, which keeps its own box, nor for a holder that is not a site, nor with no holder', () => {
    const own: CodeFacts = { ...ASKED, meters: { relay: 'tokens' } }
    const metered = describeCodeGrant(ORIGIN, plan('relay'), factsOf(own), NO_SOFTENING, 'site')
    expect(metered.rows[0]).toEqual({ code: 'RELAY_0_1', group: 'relay', budgeted: true })
    expect(metered.choices[0]?.amount?.after).toBe('tokens a day')
    for (const holder of ['integration', 'extension', 'ai-agent'] as const) expect(describeCodeGrant(ORIGIN, plan('relay'), factsOf(), NO_SOFTENING, holder).choices[0], holder).not.toHaveProperty('amount')
    const bare = describeCodeGrant(ORIGIN, plan('relay'), factsOf(), NO_SOFTENING)
    expect(bare.choices[0]).not.toHaveProperty('amount')
    expect(bare.rows[0]).not.toHaveProperty('through')
  })

  it('is plain when the facts name no integration that spends', () => {
    const plain: CodeFacts = { title: 'Summaries', icon: 'code-network', learns: {}, answeredBy: {}, meters: {} }
    expect(describeCodeGrant(ORIGIN, plan('relay'), factsOf(plain), NO_SOFTENING, 'site').choices[0]).not.toHaveProperty('amount')
  })

  it('is drawn in the first visit\'s question of a declared code, off, with the same number and the row marked', () => {
    const [row] = describeDeclaredCodes(plan('relay'), factsOf(), NO_SOFTENING, 5)
    expect(row?.choice.amount).toMatchObject({ value: 100_000, after: `tokens a day through ${NAME}` })
    expect(row?.choice.on).toBeUndefined()
    expect(row?.through).toEqual({ code: TOKENS, group: 'spend' })
  })
})

describe('the answer to that question', () => {
  const answerWith = async (result: QuestionResult, ids = ['relay', 'plain']) => {
    askQuestion.mockResolvedValueOnce(result)
    return await createCodeGrantPrompt({ factsOf: factsOf() })(ORIGIN, plan(...ids), caller(), new AbortController().signal)
  }
  const relayRow = async (): Promise<string> => {
    askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false, clicked: true })
    await createCodeGrantPrompt({ factsOf: factsOf() })(ORIGIN, plan('relay', 'plain'), caller(), new AbortController().signal)
    const at = specOf().choices?.findIndex((choice) => choice.amount !== undefined) ?? -1
    askQuestion.mockReset()
    return `r${String(at)}`
  }

  it('names the number the person settled as the figure of the group, apart from any budget of its own', async () => {
    const row = await relayRow()
    const answer = await answerWith(pressed(2, ['r0', 'r1'], { [row]: 50_000 }))
    expect(answer.groups).toEqual([{ code: 'RELAY_0_1', groups: expect.arrayContaining(['relay', 'plain']) as string[], through: { relay: { code: TOKENS, group: 'spend', dailyBudget: 50_000 } } }])
    expect(answer.groups[0]).not.toHaveProperty('budgets')
  })

  it('names no figure for a row the person switched off', async () => {
    const row = await relayRow()
    const only = await answerWith(pressed(1, ['r0', 'r1'].filter((id) => id !== row), { [row]: 50_000 }))
    expect(only.groups).toEqual([{ code: 'RELAY_0_1', groups: ['plain'] }])
  })

  it.each([0, -3, 2.5, 1_000_000_001, Number.NaN])('refuses the whole answer for a number of %j, which the panel never sends, and records nothing', async (value) => {
    const row = await relayRow()
    await expect(answerWith(pressed(2, ['r0', 'r1'], { [row]: value }))).rejects.toMatchObject({ code: 'closed' })
  })

  it('names no figure when the answer carries no number, so the group reads as one never asked', async () => {
    const answer = await answerWith(pressed(2, ['r0', 'r1']))
    expect(answer.groups.every((entry) => entry.through === undefined)).toBe(true)
  })
})

describe('the first visit\'s answer', () => {
  const offered = (id: string, over: Partial<CodeGrantPlan['codes'][number]['groups'][number]> = {}) => ({ ...group(id), ...over })
  const figure = { code: TOKENS, group: 'spend', dailyBudget: 7000 }

  it('keeps the figure of a group that is allowed, and drops that of a group the plan did not offer or that is already granted', () => {
    const wide: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'RELAY_0_1', known: true, declined: false, groups: [offered('relay'), offered('plain', { alreadyGranted: true })] }] }
    const answered = [{ code: 'RELAY_0_1', groups: ['relay', 'plain', 'other'], through: { relay: figure, plain: figure, other: figure } }]
    expect(codesAllowed(wide, answered)).toEqual([{ code: 'RELAY_0_1', groups: ['relay'], through: { relay: figure } }])
  })

  it('adds no member to a group that carries no figure', () => {
    const narrow: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'RELAY_0_1', known: true, declined: false, groups: [offered('relay')] }] }
    expect(codesAllowed(narrow, [{ code: 'RELAY_0_1', groups: ['relay'] }])).toEqual([{ code: 'RELAY_0_1', groups: ['relay'] }])
  })
})

describe('the facts that find the integration', () => {
  const principal = integrationPrincipal(ORIGIN, 'assistant') ?? ''
  const provider = (id: string, name: string): CodeProvider => ({ id, name, where: 'a hidden page of chat.eth', codes: ['BTC_NET_0_1'], call: async () => null })
  const holding = (over: Partial<BudgetHolding> = {}): BudgetHolding => ({ code: TOKENS, group: 'spend', unit: 'tokens', budget: 1000, used: 0, refused: 0, ...over })

  it('finds, for a group the first provider answers, the first metered group that provider holds, with the name it is installed under', () => {
    const service = createStandardsService()
    service.providers.add(provider(principal, NAME))
    const asked: string[] = []
    const facts = codeFactsOf(service, (holder) => { asked.push(holder); return [holding(), holding({ group: 'z' })] })('BTC_NET_0_1')
    expect(facts?.through?.read).toEqual({ code: TOKENS, group: 'spend', unit: 'tokens', holderBudget: 1000, name: NAME })
    expect(asked).toEqual([principal])
  })

  it('finds nothing when the provider holds nothing metered, when it is not an integration, or when no holdings are wired', () => {
    const service = createStandardsService()
    service.providers.add(provider(principal, NAME))
    expect(codeFactsOf(service, () => [])('BTC_NET_0_1')?.through).toEqual({})
    expect(codeFactsOf(service)('BTC_NET_0_1')?.through).toEqual({})
    const builtin = createStandardsService()
    builtin.providers.add(provider('node', 'My node'))
    let asked = 0
    expect(codeFactsOf(builtin, () => { asked += 1; return [holding()] })('BTC_NET_0_1')?.through).toEqual({})
    expect(asked, 'a provider that is no integration is not asked about').toBe(0)
  })

  it('reads the holdings at each question, so a budget the person changed is the one the box starts from', () => {
    const service = createStandardsService()
    service.providers.add(provider(principal, NAME))
    let budget = 1000
    const facts = codeFactsOf(service, () => [holding({ budget })])
    expect(facts('BTC_NET_0_1')?.through?.read?.holderBudget).toBe(1000)
    budget = 40
    expect(facts('BTC_NET_0_1')?.through?.read?.holderBudget).toBe(40)
  })

  it('finds nothing when the holdings cannot be read, and the question is the plain one', () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const service = createStandardsService()
    service.providers.add(provider(principal, NAME))
    const facts = codeFactsOf(service, () => { throw new Error('the grants could not be listed') })('BTC_NET_0_1')
    quiet.mockRestore()
    expect(facts?.through).toEqual({})
    expect(facts?.answeredBy.read?.name).toBe(NAME)
  })
})
