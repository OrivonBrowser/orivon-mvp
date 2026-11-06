import { describe, expect, it } from 'vitest'
import type { CodeGrantCaller } from '../../../broker/use-contracts.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { createWalletNotice, IMPORT_ADDRESS, INTEGRATIONS_ADDRESS, KEYRING_WORDS, NO_ACCOUNT_WORDS, noticeSpec, PRIVATE_WINDOW_WORDS, WALLET_ADDRESS } from '../wallet-notice.js'

const ORIGIN = 'https://dapp.example'
const caller = (id: unknown): CodeGrantCaller => ({ window: () => undefined, stillOn: () => true, id })
const clicked = (response: number): QuestionResult => ({ response, checkboxChecked: false, clicked: true })

/** A question that stays open until the test answers it, and ends as a way out when its signal aborts. */
function fakeAsk () {
  const shown: QuestionSpec[] = []
  const answers: Array<(result: QuestionResult) => void> = []
  const signals: AbortSignal[] = []
  return {
    shown,
    signals,
    ask: async (_caller: CodeGrantCaller | undefined, spec: QuestionSpec, signal: AbortSignal): Promise<QuestionResult> => {
      shown.push(spec)
      signals.push(signal)
      return await new Promise<QuestionResult>((resolve) => {
        answers.push(resolve)
        signal.addEventListener('abort', () => { resolve({ response: spec.cancelId, checkboxChecked: false }) }, { once: true })
      })
    },
    answer: (result: QuestionResult, index = 0) => { answers[index]?.(result) }
  }
}

describe('the words of each case', () => {
  it('says why a private window has no wallet and how to turn an Account on, with only Close', () => {
    const spec = noticeSpec('private', ORIGIN)
    expect(spec.kind).toBe('notice')
    expect(spec.message).toBe(PRIVATE_WINDOW_WORDS)
    expect(spec.detail).toContain("'Allow in private windows'")
    expect(spec.buttons).toEqual(['Close'])
    expect(spec.cancelId).toBe(0)
  })

  it('offers an import when a normal window has no OS keyring, and the wallet when it has no account', () => {
    expect(noticeSpec('needs-keyring', ORIGIN)).toMatchObject({ message: KEYRING_WORDS, buttons: ['Import a recovery phrase', 'Close'], cancelId: 1 })
    expect(noticeSpec('no-account', ORIGIN)).toMatchObject({ message: NO_ACCOUNT_WORDS, buttons: ['Open wallet', 'Close'], cancelId: 1 })
  })
})

describe('showing the notice', () => {
  it('resolves only when the person closes it, never before', async () => {
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: () => {} })
    let settled = false
    const pending = notice('private', ORIGIN, caller(1), new AbortController().signal).then(() => { settled = true })
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(settled).toBe(false)
    asked.answer(clicked(0))
    await pending
    expect(settled).toBe(true)
  })

  it('opens the import page in a new tab from the keyring notice, the wallet from the account one and the Integrations page from the setup one, and nothing when Close is pressed', async () => {
    const opened: string[] = []
    for (const [reason, button] of [['needs-keyring', 0], ['no-account', 0], ['needs-setup', 0], ['needs-keyring', 1], ['needs-setup', 1], ['private', 0]] as const) {
      const asked = fakeAsk()
      const notice = createWalletNotice({ ask: asked.ask, openTab: (url) => { opened.push(url) } })
      const done = notice(reason, ORIGIN, caller(reason + String(button)), new AbortController().signal)
      await new Promise((resolve) => setTimeout(resolve, 0))
      asked.answer(clicked(button))
      await done
    }
    expect(opened).toEqual([IMPORT_ADDRESS, WALLET_ADDRESS, INTEGRATIONS_ADDRESS])
  })

  it('does not open a tab when the notice ended without a click (a way out)', async () => {
    const opened: string[] = []
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: (url) => { opened.push(url) } })
    const done = notice('no-account', ORIGIN, caller(1), new AbortController().signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    asked.answer({ response: 0, checkboxChecked: false })
    await done
    expect(opened).toEqual([])
  })

  it('shows one notice for a tab asked twice, and both resolve at its close', async () => {
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: () => {} })
    const tab = caller('tab')
    const first = notice('private', ORIGIN, tab, new AbortController().signal)
    const second = notice('private', ORIGIN, tab, new AbortController().signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked.shown).toHaveLength(1)
    asked.answer(clicked(0))
    await Promise.all([first, second])
  })

  it('shows a notice of its own to another tab, and a new one after the first is closed', async () => {
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: () => {} })
    const one = notice('private', ORIGIN, caller('a'), new AbortController().signal)
    const other = notice('private', ORIGIN, caller('b'), new AbortController().signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked.shown).toHaveLength(2)
    asked.answer(clicked(0), 0)
    asked.answer(clicked(0), 1)
    await Promise.all([one, other])
    const again = notice('private', ORIGIN, caller('a'), new AbortController().signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(asked.shown).toHaveLength(3)
    asked.answer(clicked(0), 2)
    await again
  })

  it('lets a request that stopped waiting go, and withdraws the notice only when the last one has', async () => {
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: () => {} })
    const tab = caller('tab')
    const gone = new AbortController()
    const staying = new AbortController()
    const left = notice('private', ORIGIN, tab, gone.signal)
    const stays = notice('private', ORIGIN, tab, staying.signal)
    await new Promise((resolve) => setTimeout(resolve, 0))
    gone.abort()
    await left
    expect(asked.signals[0]?.aborted).toBe(false)
    staying.abort()
    await stays
    expect(asked.signals[0]?.aborted).toBe(true)
  })

  it('resolves at once for a request whose page already left, and never rejects when the question cannot be shown', async () => {
    const asked = fakeAsk()
    const notice = createWalletNotice({ ask: asked.ask, openTab: () => {} })
    const gone = new AbortController()
    gone.abort()
    await notice('private', ORIGIN, caller(1), gone.signal)
    const failing = createWalletNotice({ ask: () => Promise.reject(new Error('no panel')), openTab: () => {} })
    await expect(failing('private', ORIGIN, caller(2), new AbortController().signal)).resolves.toBeUndefined()
  })
})
