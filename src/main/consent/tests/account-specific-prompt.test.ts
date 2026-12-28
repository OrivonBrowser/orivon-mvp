import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { AccountOption } from '../account-specific-words.js'
import type { SofteningAnswer } from '../score-softening.js'

// The prompt asks through askQuestion, which imports 'electron' at module scope, so it is replaced here.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createAccountSpecificPrompt } = await import('../account-specific-prompt.js')
const { accountSpecificQuestion } = await import('../account-specific-words.js')

const ORIGIN = 'https://token-site.eth'
const CODE = 'TOKEN_0_1@token-site.eth'
const contents = { id: 'tab' }
const caller = (stillOn = true): CodeGrantCaller => ({ window: () => undefined, stillOn: () => stillOn, contents: () => contents })
const MAIN: AccountOption = { id: 'a0', label: 'Main account', where: 'this computer' }
const SPARE: AccountOption = { id: 'a1', label: 'Spare account', where: 'this computer' }
const NO_SCORE: SofteningAnswer = { level: undefined, badge: undefined }
const LEVEL_4: SofteningAnswer = { level: 4, badge: { level: 4, by: 'Attila' } }
const specOf = (): QuestionSpec => askQuestion.mock.calls[0]?.[1] as QuestionSpec
const pressed = (response: number, extra: Partial<QuestionResult> = {}): QuestionResult => ({ response, checkboxChecked: false, clicked: true, chosen: ['r0'], ...extra })
const ask = (accounts: readonly AccountOption[] = [MAIN, SPARE], at: CodeGrantCaller = caller()) => ({ origin: ORIGIN, code: CODE, accounts, caller: at, signal: new AbortController().signal })

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the Account (specific) question', () => {
  it('names the site, the coin and the grant, and says what the integration would learn', () => {
    const spec = accountSpecificQuestion('token-site.eth', ask(), NO_SCORE)
    expect(spec.title).toBe('token-site.eth wants to use your account for its own coin')
    expect(spec.choices).toEqual([expect.objectContaining({
      id: 'r0',
      message: `Use your account to sign for ${CODE}`,
      tag: 'Account (specific)',
      detail: 'What it learns: it can derive every address of the account you pick, so it can see all your balances and activity.',
      on: true
    })])
  })

  it('is shown red with a double press, and the accounts are the radios with the first as the default', () => {
    const spec = accountSpecificQuestion('token-site.eth', ask(), NO_SCORE)
    expect(spec.choices?.[0]?.risk).toBe('high')
    expect(spec.buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(spec.doublePressWhenRisky).toEqual([1, 2])
    expect(liveDoublePress(spec, undefined)).toEqual([1, 2])
    expect(spec.options).toEqual([
      { id: 'a0', message: 'Main account (default)', detail: 'this computer', selected: true },
      { id: 'a1', message: 'Spare account', detail: 'this computer', selected: false }
    ])
  })

  it('is shown amber with one press when the first provider rates the site Level 4 and none warns, and still says what it learns', () => {
    const spec = accountSpecificQuestion('token-site.eth', ask(), LEVEL_4)
    expect(spec.choices?.[0]?.risk).toBe('medium')
    expect(liveDoublePress(spec, undefined)).toEqual([])
    expect(spec.choices?.[0]?.detail).toContain('it can derive every address')
    expect(spec.facts?.some((line) => line.startsWith('Shown as Medium'))).toBe(true)
  })

  it('stays red when a provider warns about the site, whatever the level says', () => {
    const warned: SofteningAnswer = { ...LEVEL_4, warnings: [{ by: 'Other', kind: 'drainer' }] }
    expect(accountSpecificQuestion('token-site.eth', ask(), warned).choices?.[0]?.risk).toBe('high')
  })
})

describe('createAccountSpecificPrompt', () => {
  it('asks in the tab that asked and grants only this time on the second button, for the account picked', async () => {
    askQuestion.mockResolvedValueOnce(pressed(1, { option: 'a1' }))
    const answer = await createAccountSpecificPrompt()(ask())
    expect(askQuestion.mock.calls[0]?.[0]).toEqual({ contents })
    expect(specOf().kind).toBe('consent')
    expect(answer).toEqual({ decision: 'this-time', account: 'a1' })
    expect(holdNavigation).toHaveBeenCalledTimes(1)
  })

  it('remembers on the third button, with the default account when none was picked', async () => {
    askQuestion.mockResolvedValueOnce(pressed(2))
    expect(await createAccountSpecificPrompt()(ask([MAIN]))).toEqual({ decision: 'remembered', account: 'a0' })
  })

  it('reads Not now, and the row switched off, as nothing given', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    expect(await createAccountSpecificPrompt()(ask())).toEqual({ decision: 'not-now' })
    askQuestion.mockResolvedValueOnce(pressed(2, { chosen: [] }))
    expect(await createAccountSpecificPrompt()(ask())).toEqual({ decision: 'not-now' })
  })

  it('answers nothing for a way out', async () => {
    const { clicked: _clicked, ...way } = pressed(0)
    askQuestion.mockResolvedValueOnce(way)
    await expect(createAccountSpecificPrompt()(ask())).rejects.toMatchObject({ code: 'closed' })
  })

  it('shows nothing for a page that has left', async () => {
    await expect(createAccountSpecificPrompt()(ask([MAIN], caller(false)))).rejects.toMatchObject({ code: 'closed' })
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it('reads the score of the site before it draws', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    const softeningFor = vi.fn(async () => LEVEL_4)
    await createAccountSpecificPrompt({ softeningFor })(ask())
    expect(softeningFor).toHaveBeenCalledWith(ORIGIN, true)
    expect(specOf().choices?.[0]?.risk).toBe('medium')
  })
})
