import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'

// What createCodeGrantPrompt asks the panel when the asker is a website that has not been registered as a Web3site, and when it is one,
// for the page reader. The words are website-warning-page-reader.test.ts's; this suite is the plumbing from the asker to them.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://plain.example'
const contents = { id: 'tab' }
const caller = (): CodeGrantCaller => ({ window: () => undefined, stillOn: () => true, contents: () => contents })
const plan = (code: string, group: string, risk: number): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code, known: true, declined: false, groups: [{ id: group, words: `words of ${group}`, risk, section: 'read', alreadyGranted: false }] }] })
const READ = plan('WEB_FETCH_0_1', 'read', 5)
const FACTS: CodeFacts = { title: 'Web page reader', icon: 'code-network', learns: { read: 'the addresses of the pages you read' }, answeredBy: {} }
const factsOf: FactsOf = () => FACTS
const signal = (): AbortSignal => new AbortController().signal
const specOf = (call = 0): QuestionSpec => askQuestion.mock.calls[call]?.[1] as QuestionSpec
const pressed = (response: number, chosen?: string[]): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })
const registered = (...origins: string[]) => (origin: string): boolean => origins.includes(origin)

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('createCodeGrantPrompt: an ordinary website asking to read web pages', () => {
  it('warns, and asks for a second press on both granting buttons, when the asker is not a registered Web3site', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered() })(ORIGIN, READ, caller(), signal())
    expect(specOf()).toMatchObject({ warning: true, buttons: ['Not now', 'Only this time', 'Allow on this site'], doublePress: [1, 2] })
    expect(specOf().message).toContain('ordinary website, not a Web3site')
    expect(specOf().detail).toContain('other websites\' pages through this computer')
    expect(specOf().doublePressNote).toBeDefined()
  })

  it('asks the question a Web3site gets when the asker is registered', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered(ORIGIN) })(ORIGIN, READ, caller(), signal())
    expect(specOf()).not.toHaveProperty('warning')
    expect(specOf()).not.toHaveProperty('doublePress')
    expect(specOf()).not.toHaveProperty('detail')
  })

  it('treats an asker it cannot classify as a website, so the warning is never missing for want of a wiring', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf })(ORIGIN, READ, caller(), signal())
    expect(specOf()).toMatchObject({ warning: true, doublePress: [1, 2] })
  })

  it('classifies the origin the question names, each time it asks', async () => {
    const classify = vi.fn((origin: string) => origin === ORIGIN)
    const prompt = createCodeGrantPrompt({ factsOf, isWeb3site: classify })
    askQuestion.mockResolvedValue(pressed(0))
    await prompt(ORIGIN, READ, caller(), signal())
    await prompt(ORIGIN, READ, caller(), signal())
    expect(classify).toHaveBeenCalledTimes(2)
    expect(classify).toHaveBeenCalledWith(ORIGIN)
  })

  it('leaves the question of any other code alone, for a website too', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered() })(ORIGIN, plan('ETH_NET_0_1', 'read', 2), caller(), signal())
    expect(specOf()).not.toHaveProperty('warning')
    expect(specOf()).not.toHaveProperty('doublePress')
  })

  it('answers Only this time and Allow on this site as for any other question, and Not now as not-now', async () => {
    const prompt = createCodeGrantPrompt({ factsOf, isWeb3site: registered() })
    askQuestion.mockResolvedValueOnce(pressed(1, ['r0']))
    expect(await prompt(ORIGIN, READ, caller(), signal())).toEqual({ decision: 'this-time', groups: [{ code: 'WEB_FETCH_0_1', groups: ['read'] }] })
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0']))
    expect(await prompt(ORIGIN, READ, caller(), signal())).toEqual({ decision: 'remembered', groups: [{ code: 'WEB_FETCH_0_1', groups: ['read'] }] })
    askQuestion.mockResolvedValueOnce(pressed(0, ['r0']))
    expect(await prompt(ORIGIN, READ, caller(), signal())).toEqual({ decision: 'not-now', groups: [] })
  })
})
