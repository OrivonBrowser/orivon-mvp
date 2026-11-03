import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'

// The notice asks through askQuestion, which imports 'electron' at module scope, so it is replaced here.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { NO_ACCOUNT_NORMAL, NO_ACCOUNT_PRIVATE, accountSpecificNoticeQuestion, showAccountSpecificNotice } = await import('../account-specific-notice.js')

const ORIGIN = 'https://token-site.eth'
const contents = { id: 'tab' }
const caller = (stillOn = true): CodeGrantCaller => ({ window: () => undefined, stillOn: () => stillOn, contents: () => contents })
const ask = (extra: { privateSession?: boolean, caller?: CodeGrantCaller, signal?: AbortSignal } = {}) =>
  ({ origin: ORIGIN, privateSession: false, caller: caller(), signal: new AbortController().signal, ...extra })

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('the notice that no account is there to ask about', () => {
  it('is the question\'s title with one OK, and says why in a private window and in a normal one', () => {
    const priv = accountSpecificNoticeQuestion('token-site.eth', true)
    const normal = accountSpecificNoticeQuestion('token-site.eth', false)
    expect(priv).toMatchObject({ kind: 'notice', title: 'token-site.eth wants to use your account for its own coin', message: NO_ACCOUNT_PRIVATE, buttons: ['OK'] })
    expect(normal.message).toBe(NO_ACCOUNT_NORMAL)
    expect(NO_ACCOUNT_PRIVATE.startsWith('No account is allowed in a private window.')).toBe(true)
  })

  it('is shown in the tab that asked, holds the page while it is open, and resolves once the person closed it', async () => {
    askQuestion.mockResolvedValueOnce({ response: 0, checkboxChecked: false, clicked: true })
    await showAccountSpecificNotice(ask({ privateSession: true }))
    expect(askQuestion.mock.calls[0]?.[0]).toEqual({ contents })
    expect((askQuestion.mock.calls[0]?.[1] as { message: string }).message).toBe(NO_ACCOUNT_PRIVATE)
    expect(holdNavigation).toHaveBeenCalledTimes(1)
  })

  it('is not shown for a page that has left, and is not a success when the page leaves while it is open', async () => {
    await expect(showAccountSpecificNotice(ask({ caller: caller(false) }))).rejects.toMatchObject({ code: 'closed' })
    expect(askQuestion).not.toHaveBeenCalled()
    const controller = new AbortController()
    askQuestion.mockImplementationOnce(async () => { controller.abort(); return { response: 0, checkboxChecked: false, clicked: true } })
    await expect(showAccountSpecificNotice(ask({ signal: controller.signal }))).rejects.toMatchObject({ code: 'closed' })
  })
})
