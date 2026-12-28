// What becomes of a site's refused call: the question once for every waiting call, the answers, the day a kept limit is not asked again, and the setters
// the change goes through. The tab, the panel and the setters are written by hand here.
import { describe, expect, it, vi } from 'vitest'
import type { SpentBudget } from '../../../../broker/use-contracts.js'
import type { QuestionResult, QuestionSpec } from '../../../shell/question/question-spec.js'
import type { SpentSiteAsk } from '../../router-types.js'
import { createSiteLimitQuestions, type QuestionHooks, type SiteLimitDeps } from '../site-limit-question.js'
import { KEEP_LIMIT, LIMIT_ROW, RAISE_LIMIT } from '../site-limit-words.js'

const SITE = 'https://bisq.eth'
const ASSISTANT = 'integration:https://bisq.eth#assistant'
const own: SpentBudget = { kind: 'own', site: SITE, code: 'LLM_0_1', group: 'respond', budget: 200_000, used: 200_000 }
const through: SpentBudget = { ...own, kind: 'through', budget: 50_000, used: 50_000 }
const never = new AbortController().signal

const press = (response: number, amount?: number | null): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(amount === undefined ? {} : { amounts: { [LIMIT_ROW]: amount } }) })
const escape: QuestionResult = { response: KEEP_LIMIT, checkboxChecked: false }

interface Drawn { spec: QuestionSpec, sender: number, signal: AbortSignal, hooks: QuestionHooks, answer: (result: QuestionResult | undefined) => void }

function rig (over: Partial<SiteLimitDeps> = {}) {
  const drawn: Drawn[] = []
  let at = new Date(2026, 10, 19, 10).getTime()
  const changeOwn = vi.fn(() => true)
  const changeThrough = vi.fn(() => true)
  const openSettings = vi.fn()
  const questions = createSiteLimitQuestions({
    ask: async (sender, spec, signal, hooks) => await new Promise<QuestionResult | undefined>((resolve) => {
      const entry: Drawn = { spec, sender, signal, hooks, answer: resolve }
      drawn.push(entry)
      signal.addEventListener('abort', () => { resolve(escape) }, { once: true })
    }),
    changeOwn,
    changeThrough,
    metered: () => ({ title: 'AI model', words: 'Use your AI model', unit: 'tokens' }),
    isWeb3site: () => true,
    integrationNamed: (principal) => principal === ASSISTANT ? 'Summary desk' : undefined,
    openSettings,
    now: () => at,
    ...over
  })
  const request = (spent: SpentBudget = own, signal: AbortSignal = never, sender = 7): SpentSiteAsk => ({ spent, caller: spent.kind === 'own' ? SITE : ASSISTANT, sender, signal })
  const flush = async (): Promise<void> => { await Promise.resolve(); await Promise.resolve() }
  return { questions, drawn, changeOwn, changeThrough, openSettings, request, flush, nextDay: () => { at += 24 * 3600 * 1000 } }
}

describe('raising the limit', () => {
  it('applies the number the person typed through the setter Settings uses, and the call goes on', async () => {
    const { questions, drawn, changeOwn, request, flush } = rig()
    const waiting = questions.ask(request())
    await flush()
    expect(drawn).toHaveLength(1)
    expect(drawn[0]?.sender).toBe(7)
    drawn[0]?.answer(press(RAISE_LIMIT, 750_000))
    expect(await waiting).toBe(true)
    expect(changeOwn).toHaveBeenCalledWith(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 750_000 })
    expect(questions.counts()).toMatchObject({ shown: 0, raised: 1, wentOn: 1, kept: 0 })
  })

  it('changes a site\'s figure through an integration with the through setter, and names the integration in the words', async () => {
    const { questions, drawn, changeOwn, changeThrough, request, flush } = rig()
    const waiting = questions.ask(request(through))
    await flush()
    expect(drawn[0]?.spec.message).toContain('through Summary desk')
    drawn[0]?.answer(press(RAISE_LIMIT, 100_000))
    expect(await waiting).toBe(true)
    expect(changeThrough).toHaveBeenCalledWith(SITE, { code: 'LLM_0_1', group: 'respond', dailyBudget: 100_000 })
    expect(changeOwn).not.toHaveBeenCalled()
  })

  it.each([
    ['a number under what the site used', 200_000],
    ['an empty box', null],
    ['a number that is no budget', 2.5],
    ['more than a budget may be', 2_000_000_000]
  ])('is not applied for %s, and the call is refused', async (_name, typed) => {
    const { questions, drawn, changeOwn, request, flush } = rig()
    const waiting = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(RAISE_LIMIT, typed))
    expect(await waiting).toBe(false)
    expect(changeOwn).not.toHaveBeenCalled()
    expect(questions.counts()).toMatchObject({ raised: 0, notApplied: 1, wentOn: 0 })
  })

  it('is refused when the setter does not take the change, and counts it apart', async () => {
    const { questions, drawn, changeOwn, request, flush } = rig({ changeOwn: () => false })
    const waiting = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(RAISE_LIMIT, 500_000))
    expect(await waiting).toBe(false)
    expect(changeOwn).not.toHaveBeenCalled()
    expect(questions.counts()).toMatchObject({ raised: 0, notApplied: 1 })
  })

  it('is refused when the setter throws', async () => {
    const quiet = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { questions, drawn, request, flush } = rig({ changeOwn: () => { throw new Error('broken') } })
    const waiting = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(RAISE_LIMIT, 500_000))
    expect(await waiting).toBe(false)
    quiet.mockRestore()
  })
})

describe('keeping the limit', () => {
  it('refuses the call, and refuses the site\'s later calls at once that day with no second question', async () => {
    const { questions, drawn, changeOwn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    expect(await first).toBe(false)
    expect(await questions.ask(request())).toBe(false)
    expect(await questions.ask(request())).toBe(false)
    expect(drawn).toHaveLength(1)
    expect(changeOwn).not.toHaveBeenCalled()
    expect(questions.counts()).toMatchObject({ kept: 1, closed: 0 })
  })

  it('asks again the next day', async () => {
    const { questions, drawn, request, flush, nextDay } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    await first
    nextDay()
    const again = questions.ask(request())
    await flush()
    expect(drawn).toHaveLength(2)
    drawn[1]?.answer(press(KEEP_LIMIT))
    expect(await again).toBe(false)
  })

  it('asks again once the figure is another, the person having changed it in Settings and spent that too', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    await first
    const again = questions.ask(request({ ...own, budget: 300_000, used: 300_000 }))
    await flush()
    expect(drawn).toHaveLength(2)
    drawn[1]?.answer(press(KEEP_LIMIT))
    await again
  })

  it('treats an Escape, drawn on the screen, as keeping the limit, so the site is not asked again that day', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.hooks.shown()
    drawn[0]?.answer(escape)
    expect(await first).toBe(false)
    expect(await questions.ask(request())).toBe(false)
    expect(drawn).toHaveLength(1)
    expect(questions.counts()).toMatchObject({ shown: 1, kept: 1, closed: 0 })
  })

  it('remembers nothing when the tab was closed or went to another page: the call is refused and the next call asks again', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.hooks.shown()
    drawn[0]?.answer(undefined)
    expect(await first).toBe(false)
    const next = questions.ask(request())
    await flush()
    expect(drawn, 'the site is asked again at once').toHaveLength(2)
    expect(questions.counts()).toMatchObject({ shown: 1, kept: 0, closed: 1 })
    drawn[1]?.answer(press(KEEP_LIMIT))
    expect(await next).toBe(false)
  })

  it('remembers nothing of a question that never reached the screen, even when it ended as an Escape does', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(escape)
    expect(await first).toBe(false)
    const next = questions.ask(request())
    await flush()
    expect(drawn).toHaveLength(2)
    expect(questions.counts()).toMatchObject({ shown: 0, kept: 0, closed: 0 })
    drawn[1]?.answer(press(KEEP_LIMIT))
    await next
  })

  it('keeps a site\'s own limit and its figure through an integration apart, and one site apart from another', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    await first
    const second = questions.ask(request(through))
    const third = questions.ask(request({ ...own, site: 'https://other.eth' }))
    await flush()
    expect(drawn).toHaveLength(3)
    drawn[1]?.answer(press(KEEP_LIMIT))
    drawn[2]?.answer(press(KEEP_LIMIT))
    await Promise.all([second, third])
  })

  it('forgets a kept limit once the person raised it, so a later spent day asks again', async () => {
    const { questions, drawn, request, flush } = rig()
    const first = questions.ask(request())
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    await first
    const raised = questions.ask(request({ ...own, budget: 300_000, used: 300_000 }))
    await flush()
    drawn[1]?.answer(press(RAISE_LIMIT, 900_000))
    expect(await raised).toBe(true)
    const next = questions.ask(request())
    await flush()
    expect(drawn, 'the earlier figure is not the current one, so it is asked as new').toHaveLength(3)
    drawn[2]?.answer(press(KEEP_LIMIT))
    await next
  })
})

describe('one question for many calls', () => {
  it('shows one question for every call of the same site and group that arrives while it is open, and all go on after a raise', async () => {
    const { questions, drawn, request, flush } = rig()
    const calls = [questions.ask(request()), questions.ask(request()), questions.ask(request())]
    await flush()
    expect(drawn).toHaveLength(1)
    drawn[0]?.answer(press(RAISE_LIMIT, 800_000))
    expect(await Promise.all(calls)).toEqual([true, true, true])
    expect(questions.counts()).toMatchObject({ raised: 1, wentOn: 3 })
  })

  it('refuses all of them when the limit is kept', async () => {
    const { questions, drawn, request, flush } = rig()
    const calls = [questions.ask(request()), questions.ask(request())]
    await flush()
    drawn[0]?.answer(press(KEEP_LIMIT))
    expect(await Promise.all(calls)).toEqual([false, false])
    expect(drawn).toHaveLength(1)
  })

  it('keeps asking for the others when one call stops waiting', async () => {
    const { questions, drawn, request, flush } = rig()
    const leaving = new AbortController()
    const first = questions.ask(request(own, leaving.signal))
    const second = questions.ask(request())
    await flush()
    leaving.abort()
    expect(await first).toBe(false)
    expect(drawn[0]?.signal.aborted).toBe(false)
    drawn[0]?.answer(press(RAISE_LIMIT, 800_000))
    expect(await second).toBe(true)
  })

  it('withdraws the question when the last call that waited is gone, and remembers nothing, so the next call asks', async () => {
    const { questions, drawn, request, flush } = rig()
    const leaving = [new AbortController(), new AbortController()]
    const calls = leaving.map((one) => questions.ask(request(own, one.signal)))
    await flush()
    leaving[0]?.abort()
    await flush()
    expect(drawn[0]?.signal.aborted).toBe(false)
    leaving[1]?.abort()
    expect(await Promise.all(calls)).toEqual([false, false])
    expect(drawn[0]?.signal.aborted).toBe(true)
    await flush()
    const next = questions.ask(request())
    await flush()
    expect(drawn).toHaveLength(2)
    drawn[1]?.answer(press(KEEP_LIMIT))
    await next
  })

  it('does not ask for a call that has already stopped waiting', async () => {
    const { questions, drawn, request } = rig()
    const gone = new AbortController()
    gone.abort()
    expect(await questions.ask(request(own, gone.signal))).toBe(false)
    expect(drawn).toHaveLength(0)
  })

  it('draws the question over the tab of the first call', async () => {
    const { questions, drawn, request, flush } = rig()
    const calls = [questions.ask(request(own, never, 7)), questions.ask(request(own, never, 9))]
    await flush()
    expect(drawn.map((entry) => entry.sender)).toEqual([7])
    drawn[0]?.answer(press(KEEP_LIMIT))
    await Promise.all(calls)
  })
})

describe('what is not asked, and what is not decided', () => {
  it('asks nothing when the tab is gone, and remembers nothing', async () => {
    let gone = true
    const { questions, drawn, request, flush } = rig({ ask: async () => gone ? undefined : { response: KEEP_LIMIT, checkboxChecked: false, clicked: true } })
    expect(await questions.ask(request())).toBe(false)
    gone = false
    expect(await questions.ask(request())).toBe(false)
    await flush()
    expect(drawn).toHaveLength(0)
    expect(questions.counts()).toMatchObject({ kept: 1 })
  })

  it('asks nothing for a limit that cannot be raised, and nothing for a module it no longer describes', async () => {
    const asked = vi.fn(async () => undefined)
    const { questions } = rig({ ask: asked })
    expect(await questions.ask({ spent: { ...own, budget: 1_000_000_000, used: 1_000_000_000 }, caller: SITE, sender: 7, signal: never })).toBe(false)
    const unknown = rig({ ask: asked, metered: () => undefined })
    expect(await unknown.questions.ask(unknown.request())).toBe(false)
    expect(asked).not.toHaveBeenCalled()
  })

  it('draws an ordinary website in the warning style and a Web3site plainly', async () => {
    const web3 = rig()
    const waiting = web3.questions.ask(web3.request())
    await web3.flush()
    expect(web3.drawn[0]?.spec.warning).toBeUndefined()
    web3.drawn[0]?.answer(press(KEEP_LIMIT))
    await waiting
    const website = rig({ isWeb3site: () => false })
    const other = website.questions.ask(website.request())
    await website.flush()
    expect(website.drawn[0]?.spec.warning).toBe(true)
    website.drawn[0]?.answer(press(KEEP_LIMIT))
    await other
  })
})

describe('the link to Settings', () => {
  it('opens Settings in the window of the tab, counts it, and leaves the question open', async () => {
    const { questions, drawn, openSettings, request, flush } = rig()
    const waiting = questions.ask(request())
    await flush()
    drawn[0]?.hooks.link()
    drawn[0]?.hooks.shown()
    drawn[0]?.hooks.shown()
    expect(openSettings).toHaveBeenCalledWith(7)
    expect(drawn[0]?.signal.aborted).toBe(false)
    expect(questions.counts()).toMatchObject({ settings: 1, shown: 1 })
    drawn[0]?.answer(press(KEEP_LIMIT))
    await waiting
  })

  it('counts nothing about a site: the counts are the fixed endings and numbers only', async () => {
    const { questions } = rig()
    expect(Object.keys(questions.counts())).toEqual(['shown', 'kept', 'raised', 'settings', 'closed', 'notApplied', 'wentOn'])
  })
})
