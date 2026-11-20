import { beforeEach, describe, expect, it, vi } from 'vitest'
import { manifestWith } from '../../../broker/tests/index.test-helpers.js'
import type { CodeGrantCaller, CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { WalletConnect } from '../../wallet/wallet-connect.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import { warnsWebsite, websiteWarningDetail } from '../website-warning.js'

// The answer a person gives to a row that stands for several codes: every code it covers is answered the same way. The prompts ask through
// askQuestion, which imports 'electron' at module scope, so it is replaced here as the other prompt suites do.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')
const { createInstallConsentPrompt } = await import('../install-consent-prompt.js')

const ORIGIN = 'https://store.example'
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) }
const group = (id: string, risk: number): PlanCode['groups'][number] => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false })
const entry = (code: string, ...groups: Array<[string, number]>): PlanCode => ({ code, known: true, declined: false, groups: groups.map(([id, risk]) => group(id, risk)) })
const planOf = (...codes: PlanCode[]): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes })
const STORAGE: CodeFacts = { title: 'IPFS', icon: 'code-storage', learns: { read: 'the content you ask for', store: 'the files you keep' }, answeredBy: {} }
const factsOf: FactsOf = () => STORAGE
const signal = (): AbortSignal => new AbortController().signal
const pressed = (response: number, chosen?: string[]): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })
const specOf = (call = 0): QuestionSpec => askQuestion.mock.calls[call]?.[1] as QuestionSpec

const THREE = planOf(entry('IPFS_0_1', ['read', 2], ['store', 4]), entry('IPFS_0_2', ['read', 2], ['store', 4]), entry('IPFS_0_3', ['read', 2]))

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the code-grant question: the answer to a row that covers several codes', () => {
  it('grants every group the row covers when it is left on, in one entry for each code', async () => {
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0', 'r1']))
    const answer = await createCodeGrantPrompt({ factsOf })(ORIGIN, THREE, caller, signal())

    expect(specOf().choices?.map((choice) => [choice.id, choice.tag])).toEqual([['r0', 'IPFS_0_1 +1'], ['r1', 'IPFS_0_1 +2']])
    expect(answer).toEqual({ decision: 'remembered', groups: [{ code: 'IPFS_0_1', groups: ['store', 'read'] }, { code: 'IPFS_0_2', groups: ['store', 'read'] }, { code: 'IPFS_0_3', groups: ['read'] }] })
  })

  it('grants nothing of a row that is switched off (the riskier row is listed first), and every code of the one that is on', async () => {
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0']))
    const answer = await createCodeGrantPrompt({ factsOf })(ORIGIN, THREE, caller, signal())

    expect(answer.groups).toEqual([{ code: 'IPFS_0_1', groups: ['store'] }, { code: 'IPFS_0_2', groups: ['store'] }])
    askQuestion.mockResolvedValueOnce(pressed(2, []))
    expect((await createCodeGrantPrompt({ factsOf })(ORIGIN, THREE, caller, signal())).groups).toEqual([])
  })

  it('tells the wallet every code and group a row stands for, so a merged row never hides one behind another', async () => {
    const offer = vi.fn(async (..._asked: unknown[]) => undefined)
    const wallet = { marksUnknown: () => false, offer } as unknown as WalletConnect
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0']))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, planOf(entry('ETH_NET_0_1_READONLY', ['read', 2]), entry('ETH_NET_0_1', ['read', 2])), caller, signal())

    const rows = offer.mock.calls[0]?.[2] as Array<{ code: string, group: string | undefined }>
    expect(rows.map((row) => [row.code, row.group])).toEqual([['ETH_NET_0_1_READONLY', 'read'], ['ETH_NET_0_1', 'read']])
  })
})

describe('the website warning reads every group a row stands for', () => {
  const row = { code: 'LLM_0_2', group: 'respond', also: [{ code: 'LLM_0_1', group: 'respond' }] }

  it('warns when a group the row covers is warned about, whichever code leads the row', () => {
    expect(warnsWebsite([{ code: 'IPFS_0_1', group: 'read' }])).toBe(false)
    expect(warnsWebsite([row])).toBe(true)
    expect(websiteWarningDetail([row]).split('\n')).toHaveLength(2)
  })
})

describe('the first visit: the answer to a row that covers several codes', () => {
  const FS = manifestWith({ fs: {} })
  const prompt = () => createInstallConsentPrompt(undefined, undefined, () => false, undefined, factsOf)

  it('answers every code of a row on Grant all, with the rows drawn off to start with', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    const answer = await prompt()(ORIGIN, FS, [], undefined, THREE)

    expect(specOf().choices?.map((choice) => [choice.id, choice.tag, choice.on])).toEqual([['use0', 'IPFS_0_1 +2', undefined], ['use1', 'IPFS_0_1 +1', undefined]])
    expect(answer).toEqual({ capabilities: [], codes: [{ code: 'IPFS_0_1', groups: ['read', 'store'] }, { code: 'IPFS_0_2', groups: ['read', 'store'] }, { code: 'IPFS_0_3', groups: ['read'] }] })
  })

  it('answers every code of a row switched on at Close, and none of a row left off', async () => {
    askQuestion.mockResolvedValueOnce(pressed(1, ['use1']))
    expect(await prompt()(ORIGIN, FS, [], undefined, THREE)).toEqual({ capabilities: [], codes: [{ code: 'IPFS_0_1', groups: ['store'] }, { code: 'IPFS_0_2', groups: ['store'] }] })
    askQuestion.mockResolvedValueOnce(pressed(1, []))
    expect(await prompt()(ORIGIN, FS, [], undefined, THREE)).toEqual({ capabilities: [], codes: [] })
  })
})
