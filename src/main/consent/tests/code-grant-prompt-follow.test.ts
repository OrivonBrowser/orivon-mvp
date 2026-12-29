import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { QuestionChange, QuestionResult } from '../../shell/question/question-spec.js'
import type { ConnectOffer, WalletConnect } from '../../wallet/wallet-connect.js'

// A wallet code's question while an Account's list is still on its way: the question is drawn at once with the accounts that have answered, and
// when the wallet says its Accounts changed the prompt asks it for its offer again and, if the question would now read differently, changes the
// open question. A question drawn with no offer at all, because the wallet answered after the question stopped waiting for it, gains the wallet's
// first offer the same way. The question and the wallet are fakes: what is looked at is what the prompt asks of each, and what it settles an answer with.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://bisq.eth'
const caller: CodeGrantCaller = { window: () => undefined, stillOn: () => true, contents: () => ({ id: 'tab' }) }
const signal = (): AbortSignal => new AbortController().signal
const FACTS: CodeFacts = { title: 'Ethereum', icon: 'code-network', learns: {}, answeredBy: {} }
const factsOf: FactsOf = () => FACTS
const plan: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'ETH_0_1', known: true, declined: false, groups: [{ id: 'addresses', words: 'words of addresses', risk: 2, section: 'read' as const, alreadyGranted: false }] }] }

interface Follow { (apply: (change: QuestionChange) => boolean): () => void }
interface Asked { readonly options: { readonly follow?: Follow } }

const settledBy = (name: string, into: string[]) => async (how: string, answer: unknown): Promise<void> => { into.push(`${name}:${how}:${JSON.stringify(answer)}`) }
/** What a `settledBy` line says the wallet was handed. */
const settledWith = (line: string | undefined): Record<string, unknown> => JSON.parse((line ?? '').replace(/^[^:]*:[^:]*:/, '')) as Record<string, unknown>
const alone = (settle: ConnectOffer['settle']): ConnectOffer => ({ silent: false, lines: ['Address: 0x9858EfFD…EcaEda94 (Main account)'], separateLabel: 'Use a separate address for this site', settle })
const joined = (settle: ConnectOffer['settle']): ConnectOffer => ({
  silent: false,
  lines: [],
  separateLabel: 'Use a separate address for this site',
  accounts: { code: 'ETH_0_1', selected: 'main', offers: [{ id: 'main', label: 'Main account', where: 'this computer', address: '0x9858…Eda94' }, { id: 'late', label: 'Savings', where: 'acct.example', address: null }] },
  settle
})
const pressed = (rest: Partial<QuestionResult> = {}): QuestionResult => ({ response: 2, checkboxChecked: false, clicked: true, chosen: ['r0'], ...rest })

/** A wallet that gives its offers one after another (the last again and again), and says when its Accounts changed on the test's word. An entry may be a promise, for an offer that comes late. */
function fakeWallet (...offers: Array<ConnectOffer | Error | undefined | Promise<ConnectOffer | undefined>>) {
  const listeners = new Set<() => void>()
  let given = 0
  const asked: unknown[] = []
  const wallet: WalletConnect = {
    offer: async (...args) => {
      asked.push(args)
      const next = offers[Math.min(given++, offers.length - 1)]
      if (next instanceof Error) throw next
      return next
    },
    marksUnknown: () => false,
    onAccountsChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
  return { wallet, asked, listeners, change: () => { for (const listener of [...listeners]) listener() } }
}

const followOf = (): Follow | undefined => (askQuestion.mock.calls[0] as unknown as [unknown, unknown, Asked['options']])[2].follow
const prompt = (wallet: WalletConnect) => createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, plan, caller, signal())

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('an Account whose list comes in while the question is open', () => {
  it('joins the question: the list of accounts is drawn in it, and the answer is settled with the offer that drew it', async () => {
    const settled: string[] = []
    const { wallet, change, asked } = fakeWallet(alone(settledBy('first', settled)), joined(settledBy('second', settled)))
    const applied: QuestionChange[] = []
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.((next) => { applied.push(next); return true })
      change()
      await vi.waitFor(() => { expect(applied).toHaveLength(1) })
      return pressed({ option: 'late' })
    })
    await prompt(wallet)

    expect(asked).toHaveLength(2)
    expect(applied[0]?.optionsLabel).toBe('Answered by')
    expect(applied[0]?.options).toEqual([
      { id: 'main', message: 'Main account (default)', detail: 'this computer · 0x9858…Eda94', selected: true },
      { id: 'late', message: 'Savings', detail: 'acct.example', selected: false }
    ])
    expect(applied[0]?.detail).toContain('The address comes from the account picked above')
    expect(applied[0]?.facts).toBeUndefined()
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatch(/^second:asked:.*"account":"late"/)
  })

  it('is asked the wallet for again with what the first time was asked, and with the same word of the asker', async () => {
    const { wallet, change, asked } = fakeWallet(alone(async () => {}), joined(async () => {}))
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      let took = false
      options.follow?.(() => { took = true; return true })
      change()
      await vi.waitFor(() => { expect(took).toBe(true) })
      return pressed({ option: 'main' })
    })
    await prompt(wallet)
    expect(asked[1]).toEqual(asked[0])
  })

  it('settles with the offer the question was drawn from when the question took no change, because it had been answered', async () => {
    const settled: string[] = []
    const lists = { code: 'ETH_0_1', selected: 'a', offers: [{ id: 'a', label: 'A', address: null }, { id: 'b', label: 'B', address: null }] }
    const { wallet, change } = fakeWallet({ ...alone(settledBy('first', settled)), lists }, joined(settledBy('second', settled)))
    let asking = 0
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.(() => { asking += 1; return false })
      change()
      await vi.waitFor(() => { expect(asking).toBe(1) })
      return pressed({ option: 'b' })
    })
    await prompt(wallet)
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatch(/^first:asked:.*"listId":"b"/)
  })

  it('changes nothing when the wallet offers the question it already shows, or no offer at all, or fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const settle = async (): Promise<void> => {}
    const { wallet, change, asked } = fakeWallet(alone(settle), alone(settle), new Error('locked'))
    const applied: QuestionChange[] = []
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.((next) => { applied.push(next); return true })
      change()
      await vi.waitFor(() => { expect(asked).toHaveLength(2) })
      change()
      await vi.waitFor(() => { expect(asked).toHaveLength(3) })
      await vi.waitFor(() => { expect(error).toHaveBeenCalled() })
      return pressed()
    })
    await prompt(wallet)
    expect(applied).toEqual([])
    error.mockRestore()
  })

  it('follows one change after another, so the last offer is the one the question shows', async () => {
    const settled: string[] = []
    const two = joined(settledBy('two', settled))
    const three = { ...joined(settledBy('three', settled)), accounts: { ...two.accounts!, offers: [...two.accounts!.offers, { id: 'third', label: 'Cold', where: 'cold.example', address: null }] } }
    const { wallet, change } = fakeWallet(alone(settledBy('one', settled)), two, three)
    const applied: QuestionChange[] = []
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.((next) => { applied.push(next); return true })
      change(); change()
      await vi.waitFor(() => { expect(applied).toHaveLength(2) })
      return pressed({ option: 'third' })
    })
    await prompt(wallet)
    expect(applied.map((change) => change.options?.length)).toEqual([2, 3])
    expect(settled).toHaveLength(1)
    expect(settled[0]).toMatch(/^three:asked:.*"account":"third"/)
  })

  it('stops listening to the wallet when the question ends', async () => {
    const { wallet, listeners } = fakeWallet(alone(async () => {}))
    let stop: (() => void) | undefined
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      stop = options.follow?.(() => true)
      expect(listeners.size).toBe(1)
      return pressed({ response: 0 })
    })
    await prompt(wallet)
    stop?.()
    expect(listeners.size).toBe(0)
  })

  it('follows nothing for a wallet that cannot say its Accounts changed', async () => {
    askQuestion.mockResolvedValue(pressed({ response: 0 }))
    const plain: WalletConnect = { offer: async () => alone(async () => {}), marksUnknown: () => false }
    await prompt(plain)
    expect(followOf()).toBeUndefined()
    askQuestion.mockClear()
    const silent: WalletConnect = { offer: async () => undefined, marksUnknown: () => false }
    await prompt(silent)
    expect(followOf(), 'no offer and no way to hear the Accounts change').toBeUndefined()
  })

  it('follows nothing for a question with no wallet code in it', async () => {
    const { wallet, listeners } = fakeWallet(alone(async () => {}))
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      expect(options.follow).toBeUndefined()
      expect(listeners.size).toBe(0)
      return pressed({ response: 0 })
    })
    await createCodeGrantPrompt({ factsOf, wallet })(ORIGIN, { ...plan, codes: [{ ...plan.codes[0]!, code: 'IPFS_0_1' }] }, caller, signal())
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })
})

describe('a question drawn with no offer, because the wallet answered after the question stopped waiting for it', () => {
  it('gains the offer at the wallet\'s first read, and the answer is settled with it', async () => {
    vi.useFakeTimers()
    try {
      const settled: string[] = []
      // The look the question takes as it starts to listen finds the wallet still reading (no offer); its first read then ends and it says so.
      const { wallet, change, asked } = fakeWallet(new Promise<never>(() => {}), undefined, alone(settledBy('first', settled)))
      let drawnWith: unknown
      const applied: QuestionChange[] = []
      askQuestion.mockImplementation(async (_target: unknown, spec: unknown, options: Asked['options']) => {
        drawnWith = spec
        const took = new Promise<void>((resolve) => { options.follow?.((next) => { applied.push(next); resolve(); return true }) })
        change()
        await took
        return pressed()
      })
      const drawn = prompt(wallet)
      await vi.advanceTimersByTimeAsync(3_100)
      await drawn

      expect(drawnWith, 'drawn plain: no address line, no switch for an address of its own').toMatchObject({ kind: 'consent' })
      expect(drawnWith).not.toHaveProperty('checkboxLabel')
      expect(drawnWith).not.toHaveProperty('facts')
      expect(asked).toHaveLength(3)
      expect(applied).toHaveLength(1)
      expect(applied[0]?.facts).toEqual(['Address: 0x9858EfFD…EcaEda94 (Main account)'])
      expect(applied[0]?.checkboxLabel, 'the switch an offer brings is the one a question drawn with the offer has').toBe('Use a separate address for this site')
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatch(/^first:asked:/)
      expect(settledWith(settled[0]), 'the person left the switch it gained as it was').toMatchObject({ separate: false })
      expect(settledWith(settled[0])).not.toHaveProperty('account')
      expect(settledWith(settled[0])).not.toHaveProperty('listId')
    } finally {
      vi.useRealTimers()
    }
  })

  it('settles the person\'s own choice on the switch it gained: a ticked answer is a separate address, in the words a question drawn with its offer has', async () => {
    vi.useFakeTimers()
    try {
      const settled: string[] = []
      const { wallet, change } = fakeWallet(new Promise<never>(() => {}), undefined, alone(settledBy('first', settled)))
      const applied: QuestionChange[] = []
      askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
        const took = new Promise<void>((resolve) => { options.follow?.((next) => { applied.push(next); resolve(); return true }) })
        change()
        await took
        // The person can tick only a switch they were shown: the question had none when it was drawn, so the tick is there only if the change brought it.
        return pressed({ checkboxChecked: applied.some((each) => each.checkboxLabel !== undefined) })
      })
      const drawn = prompt(wallet)
      await vi.advanceTimersByTimeAsync(3_100)
      await drawn
      const [, firstSpec] = askQuestion.mock.calls[0] as unknown as [unknown, { checkboxLabel?: string }]
      expect(firstSpec.checkboxLabel, 'the question was drawn with no switch').toBeUndefined()
      expect(applied[0]?.checkboxLabel, 'the change brings it').toBeDefined()
      expect(settled).toHaveLength(1)
      expect(settledWith(settled[0])).toMatchObject({ separate: true })

      askQuestion.mockReset()
      const { wallet: withOffer } = fakeWallet(alone(async () => {}))
      askQuestion.mockResolvedValue(pressed({ response: 0 }))
      await prompt(withOffer)
      const [, spec] = askQuestion.mock.calls[0] as unknown as [unknown, { checkboxLabel?: string }]
      expect(spec.checkboxLabel, 'the words a late change brings are these').toBe(applied[0]?.checkboxLabel)
    } finally {
      vi.useRealTimers()
    }
  })

  it('gains the offer a wallet finished after the question stopped waiting, though the wallet said nothing more once the question listened', async () => {
    vi.useFakeTimers()
    try {
      const settled: string[] = []
      // The wallet's first read ended, and its Accounts changed, while its offer was still being put together: nobody was listening, and no later change comes.
      const { wallet, asked } = fakeWallet(new Promise<never>(() => {}), alone(settledBy('late', settled)))
      const applied: QuestionChange[] = []
      askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
        const took = new Promise<void>((resolve) => { options.follow?.((next) => { applied.push(next); resolve(); return true }) })
        await took
        return pressed()
      })
      const drawn = prompt(wallet)
      await vi.advanceTimersByTimeAsync(3_100)
      await drawn

      expect(asked, 'the draw, and the one look as the question started to listen').toHaveLength(2)
      expect(applied).toHaveLength(1)
      expect(applied[0]?.facts).toEqual(['Address: 0x9858EfFD…EcaEda94 (Main account)'])
      expect(settled).toHaveLength(1)
      expect(settled[0]).toMatch(/^late:asked:/)
      expect(settledWith(settled[0])).toMatchObject({ separate: false })
    } finally {
      vi.useRealTimers()
    }
  })

  it('takes no look as it starts to listen when it was drawn with its offer: only a change makes it ask the wallet again', async () => {
    const { wallet, asked } = fakeWallet(alone(async () => {}))
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.(() => true)
      return pressed({ response: 0 })
    })
    await prompt(wallet)
    expect(asked, 'drawn with its offer: one read, none as it listens').toHaveLength(1)
  })

  it('settles an answer pressed before the offer came without it, whether or not the wallet answers meanwhile', async () => {
    const settled: string[] = []
    const { wallet, change, asked } = fakeWallet(undefined, alone(settledBy('late', settled)))
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      // The question is answered before the change is taken: the panel has no question left to change.
      options.follow?.(() => false)
      change()
      // The draw, the look as the question started to listen, and the look at the change: none of them is taken, the question having been answered.
      await vi.waitFor(() => { expect(asked).toHaveLength(3) })
      return pressed()
    })
    await prompt(wallet)
    expect(settled).toEqual([])
  })

  it('leaves the question as it was when the wallet still has no offer after its first read', async () => {
    const { wallet, change, asked } = fakeWallet(undefined, undefined)
    const applied: QuestionChange[] = []
    askQuestion.mockImplementation(async (_target: unknown, _spec: unknown, options: Asked['options']) => {
      options.follow?.((next) => { applied.push(next); return true })
      change()
      await vi.waitFor(() => { expect(asked).toHaveLength(3) })
      return pressed()
    })
    await prompt(wallet)
    expect(applied).toEqual([])
  })
})
