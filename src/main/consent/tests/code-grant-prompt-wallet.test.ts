import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { SofteningAnswer } from '../score-softening.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import type { ConnectOffer, WalletConnect } from '../../wallet/wallet-connect.js'

// The wallet's part of the question, with the wallet a fake: what the prompt does with an offer. Whether an offer is silent is the
// wallet's decision and `wallet-connect.test.ts`'s; here a silent offer is given and the prompt must not draw, and a plain one must.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://bisq.eth'
const caller = (stillOn = true): CodeGrantCaller => ({ window: () => undefined, stillOn: () => stillOn, contents: () => ({ id: 'tab' }) })
const signal = (): AbortSignal => new AbortController().signal
const FACTS: CodeFacts = { title: 'Ethereum', icon: 'code-network', learns: {}, answeredBy: {} }
const factsOf: FactsOf = () => FACTS
const unlocked: SofteningAnswer = { level: 4, badge: { level: 4, by: 'Attila' }, unlock: true, autoConnect: true }
const lookup = (answer: SofteningAnswer) => async () => answer

function plan (...codes: Array<[string, string[]]>): CodeGrantPlan {
  return { origin: ORIGIN, unasked: true, codes: codes.map(([code, groups]) => ({ code, known: true, declined: false, groups: groups.map((id) => ({ id, words: `words of ${id}`, risk: 2, section: 'read' as const, alreadyGranted: false })) })) }
}

const specOf = (): QuestionSpec => askQuestion.mock.calls[0]?.[1] as QuestionSpec
const pressed = (response: number, rest: Partial<QuestionResult> = {}): QuestionResult => ({ response, checkboxChecked: false, clicked: true, chosen: ['r0', 'r1'], ...rest })

/** A wallet whose marks of the asking site are known, or not: the prompt reads that from the wallet itself, whatever its offer says. */
function fakeWallet (offer: Partial<ConnectOffer> = {}, unknown = false): { wallet: WalletConnect, settled: Array<[string, unknown]>, asked: unknown[], marksAsked: string[] } {
  const settled: Array<[string, unknown]> = []
  const asked: unknown[] = []
  const marksAsked: string[] = []
  const wallet: WalletConnect = {
    offer: async (principal, display, rows, facts) => {
      asked.push({ principal, display, rows, facts })
      return { silent: false, lines: ['Address: 0x9858EfFD…EcaEda94 (Main account)'], separateLabel: 'Use a separate address for this site', settle: async (how, answer) => { settled.push([how, answer]) }, ...offer }
    },
    marksUnknown: (principal) => { marksAsked.push(principal); return unknown }
  }
  return { wallet, settled, asked, marksAsked }
}

/** A wallet with no offer to make: nothing arrives, it throws, or it is never answered. */
const NO_OFFER: Record<string, WalletConnect['offer']> = {
  'has nothing to offer': async () => undefined,
  'cannot read its address': async () => { throw new Error('locked') },
  'is slower than the question waits': async () => await new Promise<never>(() => {})
}

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('a question answered without being drawn', () => {
  it('gives every row of a silent offer for good, records it as made by Level 4, and asks no one', async () => {
    const { wallet, settled, asked } = fakeWallet({ silent: true })
    const answer = await createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']], ['BTC_0_1', ['addresses']]), caller(), signal())

    expect(askQuestion).not.toHaveBeenCalled()
    expect(answer).toEqual({ decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }, { code: 'BTC_0_1', groups: ['addresses'] }] })
    expect(settled).toEqual([['level-4', { codes: ['ETH_0_1', 'BTC_0_1'], separate: false, decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }, { code: 'BTC_0_1', groups: ['addresses'] }] }]])
    expect(asked).toMatchObject([{ principal: ORIGIN, facts: { unlock: true, autoConnectOn: true } }])
  })

  it('tells the wallet what the score said: no unlock for a score that did not unlock, and the setting as it stands', async () => {
    const { wallet, asked } = fakeWallet()
    askQuestion.mockResolvedValue(pressed(0))
    await createCodeGrantPrompt({ factsOf, softeningFor: lookup({ level: undefined, badge: undefined }), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())
    await createCodeGrantPrompt({ factsOf, softeningFor: lookup({ ...unlocked, autoConnect: false }), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())

    expect(asked).toMatchObject([{ facts: { unlock: false, autoConnectOn: false } }, { facts: { unlock: true, autoConnectOn: false } }])
  })

  it('answers nothing for a page that left before the wallet was read', async () => {
    const { wallet, settled } = fakeWallet({ silent: true })
    let gone = false
    const leaving: CodeGrantCaller = { window: () => undefined, stillOn: () => !gone, contents: () => ({}) }
    const slow: WalletConnect = { offer: async (...args) => { const offer = await wallet.offer(...args); gone = true; return offer }, marksUnknown: () => false }
    await expect(createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet: slow })(ORIGIN, plan(['ETH_0_1', ['addresses']]), leaving, signal())).rejects.toMatchObject({ code: 'closed' })
    expect(settled).toEqual([])
  })

  it('ends the question unanswered when the wallet cannot keep the choice, so the page is given no grant', async () => {
    const { wallet } = fakeWallet({ silent: true, settle: async () => { throw new Error('disk') } })
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await expect(createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())).rejects.toMatchObject({ code: 'unavailable' })
    error.mockRestore()
  })
})

describe('a question the person is asked', () => {
  it('is drawn when the wallet does not answer it, with the address line, the switch for an address of its own and no list', async () => {
    const { wallet } = fakeWallet()
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, softeningFor: lookup({ level: undefined, badge: undefined }), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())

    expect(specOf().facts).toEqual(['Address: 0x9858EfFD…EcaEda94 (Main account)'])
    expect(specOf().checkboxLabel).toBe('Use a separate address for this site')
    expect(specOf()).not.toHaveProperty('options')
  })

  it('offers the lists as a pick-one, the first selected, with the address each gives', async () => {
    const lists = { code: 'ETH_0_1', selected: 'a', offers: [{ id: 'a', label: 'Ethereum (MetaMask path)', address: '0x9858…Eda94' }, { id: 'b', label: 'Ledger Live path', address: null }] }
    const { wallet } = fakeWallet({ lists })
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())

    expect(specOf().options).toEqual([
      { id: 'a', message: 'Ethereum (MetaMask path) (default)', detail: '0x9858…Eda94', selected: true },
      { id: 'b', message: 'Ledger Live path', selected: false }
    ])
    expect(specOf().optionsLabel).toBe('Addresses from')
    expect(specOf().detail).toContain('The address comes from the list picked above')
  })

  it('hands the wallet the codes the person left on, their switch and their pick, and gives the page the same answer as without a wallet', async () => {
    const lists = { code: 'ETH_0_1', selected: 'a', offers: [{ id: 'a', label: 'A', address: null }, { id: 'b', label: 'B', address: null }] }
    const { wallet, settled } = fakeWallet({ lists })
    askQuestion.mockResolvedValueOnce(pressed(2, { checkboxChecked: true, option: 'b', chosen: ['r0'] }))
    const answer = await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']]), caller(), signal())

    expect(answer).toEqual({ decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses'] }] })
    expect(settled).toEqual([['asked', { codes: ['ETH_0_1'], separate: true, listId: 'b', decision: 'remembered', groups: [{ code: 'ETH_0_1', groups: ['addresses'] }] }]])
  })

  it('hands the wallet the decision, so Only this time ends no switch-off', async () => {
    const { wallet, settled } = fakeWallet()
    askQuestion.mockResolvedValueOnce(pressed(1))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']]), caller(), signal())
    expect(settled).toMatchObject([['asked', { decision: 'this-time', groups: [{ code: 'ETH_0_1', groups: ['addresses', 'sign'] }] }]])
  })

  it('offers this time only, and gives the page no grant to keep, while what the person switched off could not be read', async () => {
    const { wallet, settled, marksAsked } = fakeWallet({}, true)
    askQuestion.mockResolvedValueOnce(pressed(2))
    const answer = await createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']]), caller(), signal())

    expect(specOf().buttons).toEqual(['Not now', 'Only this time'])
    expect(specOf().detail).toContain('this time only')
    expect(answer).toMatchObject({ decision: 'this-time' })
    expect(settled).toMatchObject([['asked', { decision: 'this-time' }]])
    expect(marksAsked).toEqual([ORIGIN])
  })

  it.each(Object.keys(NO_OFFER))('offers this time only, and gives the page no grant to keep, while the marks are not known and the wallet %s', async (name) => {
    vi.useFakeTimers()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const wallet: WalletConnect = { offer: NO_OFFER[name] as WalletConnect['offer'], marksUnknown: () => true }
      askQuestion.mockResolvedValueOnce(pressed(2))
      const drawn = createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']]), caller(), signal())
      await vi.advanceTimersByTimeAsync(3_100)
      const answer = await drawn

      expect(specOf().buttons).toEqual(['Not now', 'Only this time'])
      expect(specOf().detail).toContain('this time only')
      expect(specOf()).not.toHaveProperty('checkboxLabel')
      expect(answer).toMatchObject({ decision: 'this-time' })
    } finally {
      vi.useRealTimers()
      error.mockRestore()
    }
  })

  it('does not answer for the person while the marks are not known, whatever the wallet\'s offer says', async () => {
    const { wallet, settled } = fakeWallet({ silent: true }, true)
    askQuestion.mockResolvedValueOnce(pressed(2))
    const answer = await createCodeGrantPrompt({ factsOf, softeningFor: lookup(unlocked), wallet })(ORIGIN, plan(['ETH_0_1', ['addresses', 'sign']]), caller(), signal())

    expect(askQuestion).toHaveBeenCalledTimes(1)
    expect(specOf().buttons).toEqual(['Not now', 'Only this time'])
    expect(answer).toMatchObject({ decision: 'this-time' })
    expect(settled).toMatchObject([['asked', { decision: 'this-time' }]])
  })

  it('leaves a question with no wallet code in it as it was, whatever the marks', async () => {
    const { wallet, marksAsked } = fakeWallet({}, true)
    askQuestion.mockResolvedValueOnce(pressed(2))
    const answer = await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['IPFS_0_1', ['store']]), caller(), signal())

    expect(specOf().buttons).toEqual(['Not now', 'Only this time', 'Allow on this site'])
    expect(answer).toMatchObject({ decision: 'remembered' })
    expect(marksAsked).toEqual([])
  })

  it('offers the accounts as the pick-one instead of the lists, each named with where it is kept, and hands the wallet the pick as an account', async () => {
    const accounts = { code: 'ETH_0_1', selected: 'a0', offers: [{ id: 'a0', label: 'Main account', where: 'this computer', address: '0x9858…Eda94' }, { id: 'a1', label: 'Savings', where: 'acct.example', address: null }] }
    const lists = { code: 'ETH_0_1', selected: 'x', offers: [{ id: 'x', label: 'X', address: null }, { id: 'y', label: 'Y', address: null }] }
    const { wallet, settled } = fakeWallet({ accounts, lists, lines: [] })
    askQuestion.mockResolvedValueOnce(pressed(2, { option: 'a1', chosen: ['r0'] }))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())

    expect(specOf().options).toEqual([
      { id: 'a0', message: 'Main account (default)', detail: 'this computer · 0x9858…Eda94', selected: true },
      { id: 'a1', message: 'Savings', detail: 'acct.example', selected: false }
    ])
    expect(specOf().optionsLabel).toBe('Answered by')
    expect(specOf().detail).toContain('The address comes from the account picked above')
    expect(specOf().detail).not.toContain('list picked above')
    expect(settled).toMatchObject([['asked', { codes: ['ETH_0_1'], separate: false, account: 'a1' }]])
    expect(settled[0]?.[1]).not.toHaveProperty('listId')
  })

  it('records nothing for Not now, and names no code the person switched off', async () => {
    const { wallet, settled } = fakeWallet()
    askQuestion.mockResolvedValueOnce(pressed(0, { checkboxChecked: true }))
    expect(await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())).toEqual({ decision: 'not-now', groups: [] })
    askQuestion.mockResolvedValueOnce(pressed(1, { chosen: [] }))
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())
    expect(settled).toEqual([])
  })

  it('asks the plain question when the wallet is slow, and settles the asker when it aborts', async () => {
    vi.useFakeTimers()
    try {
      const never: WalletConnect = { offer: async () => await new Promise<never>(() => {}), marksUnknown: () => false }
      askQuestion.mockResolvedValue(pressed(0))
      const drawn = createCodeGrantPrompt({ factsOf, wallet: never })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())
      await vi.advanceTimersByTimeAsync(3_100)
      await drawn
      expect(askQuestion).toHaveBeenCalledTimes(1)
      expect(specOf()).not.toHaveProperty('checkboxLabel')

      const controller = new AbortController()
      const aborted = createCodeGrantPrompt({ factsOf, wallet: never })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), controller.signal)
      const settledAsker = expect(aborted).rejects.toMatchObject({ code: 'closed' })
      controller.abort()
      await settledAsker
      expect(askQuestion).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('is the plain question when the wallet offers nothing or cannot say', async () => {
    askQuestion.mockResolvedValue(pressed(0))
    const none: WalletConnect = { offer: async () => undefined, marksUnknown: () => false }
    const broken: WalletConnect = { offer: async () => { throw new Error('locked') }, marksUnknown: () => false }
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    await createCodeGrantPrompt({ factsOf, wallet: none })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())
    await createCodeGrantPrompt({ factsOf, wallet: broken })(ORIGIN, plan(['ETH_0_1', ['addresses']]), caller(), signal())
    error.mockRestore()

    expect(askQuestion).toHaveBeenCalledTimes(2)
    for (const call of askQuestion.mock.calls) {
      const spec = call[1] as QuestionSpec
      expect(spec).not.toHaveProperty('checkboxLabel')
      expect(spec).not.toHaveProperty('options')
    }
  })
})
