import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { QuestionChange, QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { ConnectOffer, WalletConnect } from '../../wallet/wallet-connect.js'

// A question about a wallet code while an installed Account's first list is still being read: it is drawn with the Account in it, once the wallet says the
// list ended, and not before; one that does not end in time is left out and joins the open question. The question and the wallet are fakes: what is looked at
// is when the prompt draws, what it asks the wallet and what it settles an answer with.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://bisq.eth'
const caller = (stillOn: () => boolean = () => true): CodeGrantCaller => ({ window: () => undefined, stillOn, contents: () => ({ id: 'tab' }) })
const FACTS: CodeFacts = { title: 'Ethereum', icon: 'code-network', learns: {}, answeredBy: {} }
const factsOf: FactsOf = () => FACTS
const plan = (code = 'ETH_0_1'): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code, known: true, declined: false, groups: [{ id: 'addresses', words: 'words of addresses', risk: 2, section: 'read' as const, alreadyGranted: false }] }] })

const settledBy = (name: string, into: string[]) => async (how: string, answer: unknown): Promise<void> => { into.push(`${name}:${how}:${JSON.stringify(answer)}`) }
const alone = (settle: ConnectOffer['settle'], silent = false): ConnectOffer => ({ silent, lines: ['Address: 0x9858EfFD…EcaEda94 (Main account)'], separateLabel: 'Use a separate address for this site', settle })
const joined = (settle: ConnectOffer['settle']): ConnectOffer => ({
  silent: false,
  lines: [],
  separateLabel: 'Use a separate address for this site',
  accounts: { code: 'ETH_0_1', selected: 'main', offers: [{ id: 'main', label: 'Main account', where: 'this computer', address: '0x9858…Eda94' }, { id: 'late', label: 'Savings', where: 'acct.example', address: null }] },
  settle
})
const pressed = (rest: Partial<QuestionResult> = {}): QuestionResult => ({ response: 2, checkboxChecked: false, clicked: true, chosen: ['r0'], ...rest })
const specOf = (): QuestionSpec => askQuestion.mock.calls[0]?.[1] as QuestionSpec

interface Follow { (apply: (change: QuestionChange) => boolean): () => void }

/** A wallet that gives its offers one after another (the last again and again), whose first list comes when the test says: `coming` is what `firstListsEnd` hands out until `give` resolves it, and nothing after. */
function fakeWallet (...offers: ConnectOffer[]) {
  let given = 0
  let release: (() => void) | undefined
  let waiting: Promise<void> | undefined = new Promise<void>((resolve) => { release = () => { waiting = undefined; resolve() } })
  const listeners = new Set<() => void>()
  const asked: unknown[] = []
  const looked = vi.fn()
  const wallet: WalletConnect = {
    offer: async (...args) => {
      asked.push(args)
      return offers[Math.min(given++, offers.length - 1)]
    },
    marksUnknown: () => false,
    onAccountsChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    firstListsEnd: () => { looked(); return waiting }
  }
  return { wallet, asked, looked, give: () => { release?.() }, change: () => { for (const listener of [...listeners]) listener() } }
}

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}); vi.spyOn(console, 'warn').mockImplementation(() => {}) })

describe('a question whose Account\'s first list is still being read', () => {
  it('is drawn once the list ended, with the Account in it, and the answer is settled with the offer that drew it', async () => {
    const settled: string[] = []
    const { wallet, asked, give } = fakeWallet(alone(settledBy('first', settled)), joined(settledBy('second', settled)))
    askQuestion.mockResolvedValue(pressed({ option: 'late' }))
    const drawing = createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(), caller(), new AbortController().signal)
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    await new Promise<void>((resolve) => { setTimeout(resolve, 20) })
    expect(askQuestion, 'nothing is drawn while the list is on its way').not.toHaveBeenCalled()

    give()
    await drawing
    expect(asked, 'the wallet was asked again once the list was in').toHaveLength(2)
    expect(askQuestion).toHaveBeenCalledTimes(1)
    expect(specOf().options?.map((option) => option.id), 'the question is drawn with every Account').toEqual(['main', 'late'])
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatch(/^second:asked:.*"account":"late"/)
  })

  it('is drawn at once when no list is on its way, with the wallet asked once', async () => {
    const { wallet: held, asked, looked } = fakeWallet(alone(async () => {}))
    const wallet: WalletConnect = { ...held, firstListsEnd: () => { looked(); return undefined } }
    askQuestion.mockResolvedValue(pressed({ response: 0 }))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(), caller(), new AbortController().signal)
    expect(looked).toHaveBeenCalledTimes(1)
    expect(asked).toHaveLength(1)
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })

  it('is drawn without the Account when the list does not end in time, which joins the open question when it comes', async () => {
    vi.useFakeTimers()
    try {
      const settled: string[] = []
      const { wallet, asked, change } = fakeWallet(alone(settledBy('first', settled)), alone(settledBy('first-again', settled)), joined(settledBy('joined', settled)))
      const applied: QuestionChange[] = []
      askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: { follow?: Follow }) => {
        const took = new Promise<void>((resolve) => { options.follow?.((next) => { applied.push(next); resolve(); return true }) })
        change()
        await took
        return pressed({ option: 'late' })
      })
      const drawing = createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(), caller(), new AbortController().signal)
      await vi.advanceTimersByTimeAsync(9_900)
      expect(askQuestion, 'the wait has not ended').not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(200)
      await drawing

      expect(askQuestion).toHaveBeenCalledTimes(1)
      expect(specOf()).not.toHaveProperty('options')
      expect(applied).toHaveLength(1)
      expect(applied[0]?.options?.map((option) => option.id)).toEqual(['main', 'late'])
      expect(asked).toHaveLength(3)
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatch(/^joined:asked:.*"account":"late"/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('never delays an answer that needs no question', async () => {
    const settled: string[] = []
    const { wallet, looked } = fakeWallet(alone(settledBy('silent', settled), true))
    const answer = await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(), caller(), new AbortController().signal)
    expect(answer.decision).toBe('remembered')
    expect(looked).not.toHaveBeenCalled()
    expect(askQuestion).not.toHaveBeenCalled()
    expect(settled).toHaveLength(1)
  })

  it('answers without a question when the offer made after the wait is a silent one', async () => {
    const settled: string[] = []
    const { wallet, give, looked } = fakeWallet(alone(settledBy('first', settled)), alone(settledBy('second', settled), true))
    const drawing = createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(), caller(), new AbortController().signal)
    await vi.waitFor(() => { expect(looked).toHaveBeenCalled() })
    give()
    expect((await drawing).decision).toBe('remembered')
    expect(askQuestion).not.toHaveBeenCalled()
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatch(/^second:level-4:/)
  })

  it('waits for nothing in a question with no wallet code in it', async () => {
    const { wallet, looked } = fakeWallet(alone(async () => {}))
    askQuestion.mockResolvedValue(pressed({ response: 0 }))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan('IPFS_0_1'), caller(), new AbortController().signal)
    expect(looked).not.toHaveBeenCalled()
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })

  it('draws nothing for a page that left, or an asker that gave up, while the list is waited for', async () => {
    let on = true
    const left = fakeWallet(alone(async () => {}), joined(async () => {}))
    const gone = createCodeGrantPrompt({ factsOf, wallet: left.wallet })(ORIGIN, plan(), caller(() => on), new AbortController().signal)
    const goneSettled = expect(gone).rejects.toMatchObject({ code: 'closed' })
    await vi.waitFor(() => { expect(left.looked).toHaveBeenCalled() })
    on = false
    left.give()
    await goneSettled

    const gaveUp = new AbortController()
    const stopped = fakeWallet(alone(async () => {}), joined(async () => {}))
    const aborted = createCodeGrantPrompt({ factsOf, wallet: stopped.wallet })(ORIGIN, plan(), caller(), gaveUp.signal)
    const abortedSettled = expect(aborted).rejects.toMatchObject({ code: 'closed' })
    await vi.waitFor(() => { expect(stopped.looked).toHaveBeenCalled() })
    gaveUp.abort()
    await abortedSettled
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it('is not asked again of a wallet that cannot say its first lists', async () => {
    let offers = 0
    const plain: WalletConnect = { offer: async () => { offers += 1; return alone(async () => {}) }, marksUnknown: () => false }
    askQuestion.mockResolvedValue(pressed({ response: 0 }))
    await createCodeGrantPrompt({ factsOf, wallet: plain })(ORIGIN, plan(), caller(), new AbortController().signal)
    expect(offers, 'the wallet was asked for its offer once').toBe(1)
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })
})
