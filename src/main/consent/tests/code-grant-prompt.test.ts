import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CodeGrantCaller, CodeGrantPlan, PlanCode } from '../../../broker/use-contracts.js'
import type { CodeFacts, FactsOf } from '../code-grant-words.js'
import type { SofteningAnswer } from '../score-softening.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'
import type { QuestionResult, QuestionSpec } from '../../shell/question/question-spec.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

// A `.eth` name is the browser's own while a name resolver of `.eth` is on the integration path.
beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

// createCodeGrantPrompt asks through askQuestion, which imports 'electron' at module scope, so it is replaced here. This suite
// confirms the plumbing (the spec the panel gets, how a button and the switches become an answer, that a way out answers
// nothing); the words are code-grant-words.test.ts's.
const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn()
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { createCodeGrantPrompt } = await import('../code-grant-prompt.js')

const ORIGIN = 'https://bisq.eth'
const contents = { id: 'tab' }
const caller = (stillOn = true): CodeGrantCaller => ({ window: () => undefined, stillOn: () => stillOn, contents: () => contents })
const group = (id: string, risk: number): PlanCode['groups'][number] => ({ id, words: `words of ${id}`, risk, section: 'read', alreadyGranted: false })
const plan = (groups: Array<[string, number]>, code = 'ETH_NET_0_1'): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code, known: true, declined: false, groups: groups.map(([id, risk]) => group(id, risk)) }] })
const NET: CodeFacts = { title: 'Ethereum network', icon: 'code-network', learns: { read: 'the addresses you ask about' }, answeredBy: {} }
const factsOf: FactsOf = () => NET
const signal = (): AbortSignal => new AbortController().signal
const specOf = (call = 0): QuestionSpec => askQuestion.mock.calls[call]?.[1] as QuestionSpec
const pressed = (response: number, chosen?: string[]): QuestionResult => ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })
const answering = (softening: SofteningAnswer) => async () => softening

beforeEach(() => { askQuestion.mockReset(); holdNavigation.mockReset().mockReturnValue(() => {}) })

describe('createCodeGrantPrompt: the question', () => {
  it('is a consent question in the asking tab, with every row on and the three buttons guarded where they grant', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf })(ORIGIN, plan([['read', 2], ['broadcast', 4]]), caller(), signal())

    expect(askQuestion.mock.calls[0]?.[0]).toEqual({ contents })
    expect(specOf()).toMatchObject({
      kind: 'consent',
      origin: 'bisq.eth',
      title: 'bisq.eth wants to use your Ethereum network',
      buttons: ['Not now', 'Only this time', 'Allow on this site'],
      cancelId: 0,
      guarded: [1, 2],
      doublePressWhenRisky: [1, 2],
      focus: 'dialog'
    })
    expect(specOf().choices?.map((choice) => [choice.id, choice.on, choice.risk])).toEqual([['r0', true, 'medium'], ['r1', true, 'low']])
  })

  describe('a code no module defines', () => {
    const unknown = (code: string): CodeGrantPlan => ({ origin: ORIGIN, unasked: true, codes: [{ code, known: false, declined: false, groups: [] }] })
    const none: FactsOf = () => undefined

    it('is worded as the site\'s own when the code names the asking site as its definer', async () => {
      askQuestion.mockResolvedValueOnce(pressed(0))
      await createCodeGrantPrompt({ factsOf: none })(ORIGIN, unknown('QUOTE_0_1@bisq.eth'), caller(), signal())
      expect(specOf().choices?.[0]?.message).toBe('Use QUOTE_0_1@bisq.eth, a standard bisq.eth defines')
    })

    it('keeps the generic words for a code another host defines, a code with no definer, and a subdomain of the site', async () => {
      askQuestion.mockResolvedValue(pressed(0))
      for (const code of ['QUOTE_0_1@other.eth', 'QUOTE_0_1', 'QUOTE_0_1@sub.bisq.eth']) {
        await createCodeGrantPrompt({ factsOf: none })(ORIGIN, unknown(code), caller(), signal())
        expect(specOf(askQuestion.mock.calls.length - 1).choices?.[0]?.message, code).toBe(`Use ${code}, a standard this browser does not describe`)
      }
    })

    it('keeps the generic words for a code some module defines that no page may use', async () => {
      askQuestion.mockResolvedValueOnce(pressed(0))
      await createCodeGrantPrompt({ factsOf })(ORIGIN, unknown('QUOTE_0_1@bisq.eth'), caller(), signal())
      expect(specOf().choices?.[0]?.message).toBe('Use QUOTE_0_1@bisq.eth, a standard this browser does not describe')
    })
  })

  it('draws the asker\'s score beside the origin, and nothing while it is pending', async () => {
    askQuestion.mockResolvedValue(pressed(0))
    await createCodeGrantPrompt({ factsOf, softeningFor: answering({ level: undefined, badge: { level: 3, by: 'Attila' } }) })(ORIGIN, plan([['read', 2]]), caller(), signal())
    await createCodeGrantPrompt({ factsOf, softeningFor: answering({ level: undefined, badge: { level: null } }) })(ORIGIN, plan([['read', 2]]), caller(), signal())
    await createCodeGrantPrompt({ factsOf, softeningFor: answering({ level: undefined, badge: undefined }) })(ORIGIN, plan([['read', 2]]), caller(), signal())

    expect(specOf(0).badge).toEqual({ level: 3, by: 'Attila' })
    expect(specOf(1).badge).toEqual({ level: null })
    expect(specOf(2)).not.toHaveProperty('badge')
  })

  it('asks the lookup for the badge, and never softens a high row while the score is pending', async () => {
    askQuestion.mockResolvedValue(pressed(0))
    const lookup = vi.fn(answering({ level: undefined, badge: undefined }))
    await createCodeGrantPrompt({ factsOf, softeningFor: lookup })(ORIGIN, plan([['read', 8]]), caller(), signal())

    expect(lookup).toHaveBeenCalledWith(ORIGIN, true)
    expect(specOf().choices?.[0]?.risk).toBe('high')
    expect(specOf().facts).toBeUndefined()
    expect(specOf().choices?.[0]?.detail).toContain('What it learns: the addresses you ask about')
  })

  it('shows a high row as medium for a Level 4 site, and says which provider\'s word that rests on', async () => {
    askQuestion.mockResolvedValue(pressed(0))
    await createCodeGrantPrompt({ factsOf, softeningFor: answering({ level: 4, badge: { level: 4, by: 'Attila' } }) })(ORIGIN, plan([['sign', 8], ['read', 2]]), caller(), signal())

    expect(specOf().choices?.map((choice) => choice.risk)).toEqual(['medium', 'low'])
    expect(specOf().facts?.[0]).toBe('Shown as Medium because Attila rates bisq.eth Level 4.')
  })

  it('makes both granting buttons double presses while a high row is on, and single presses once it is switched off', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf })(ORIGIN, plan([['sign', 8], ['read', 2]]), caller(), signal())
    const spec = specOf()
    expect(liveDoublePress(spec, undefined)).toEqual([1, 2])
    expect(liveDoublePress(spec, new Set(['r1']))).toEqual([])
  })

  it('names the enabled extensions that reach the site', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, extensionsOnSite: async () => ['uBlock', 'Dark Reader'] })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(specOf().detail).toContain('uBlock, Dark Reader')
  })

  it('holds the tab where it is while the question is open and lets go after it', async () => {
    const release = vi.fn()
    holdNavigation.mockReturnValue(release)
    askQuestion.mockImplementationOnce(async () => { expect(release).not.toHaveBeenCalled(); return pressed(0) })
    await createCodeGrantPrompt({ factsOf })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(holdNavigation).toHaveBeenCalledWith(contents)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('shows nothing for a page that left while the score was read, or that stopped waiting', async () => {
    const prompt = createCodeGrantPrompt({ factsOf })
    await expect(prompt(ORIGIN, plan([['read', 2]]), caller(false), signal())).rejects.toMatchObject({ code: 'closed' })
    const stopped = new AbortController()
    stopped.abort()
    await expect(prompt(ORIGIN, plan([['read', 2]]), caller(), stopped.signal)).rejects.toMatchObject({ code: 'closed' })
    expect(askQuestion).not.toHaveBeenCalled()
  })

  it('shows nothing when the plan has nothing left to ask', async () => {
    const empty: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'ETH_NET_0_1', known: true, declined: true, groups: [group('read', 2)] }] }
    expect(await createCodeGrantPrompt({ factsOf })(ORIGIN, empty, caller(), signal())).toEqual({ decision: 'this-time', groups: [] })
    expect(askQuestion).not.toHaveBeenCalled()
  })
})

describe('createCodeGrantPrompt: the answer', () => {
  const two = plan([['read', 2], ['broadcast', 4]])

  it('is not-now for a pressed Not now, with no group', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0, ['r0', 'r1']))
    expect(await createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), signal())).toEqual({ decision: 'not-now', groups: [] })
  })

  it('is this-time for Only this time and remembered for Allow on this site, with the groups left on', async () => {
    askQuestion.mockResolvedValueOnce(pressed(1, ['r1']))
    expect(await createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), signal())).toEqual({ decision: 'this-time', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] })
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0', 'r1']))
    expect(await createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), signal())).toEqual({ decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['broadcast', 'read'] }] })
  })

  it('names no group for a row switched off, and none for a generic row', async () => {
    const generic: CodeGrantPlan = { origin: ORIGIN, unasked: true, codes: [{ code: 'XMR_0_1', known: false, declined: false, groups: [] }, ...plan([['read', 2]]).codes] }
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0']))
    expect(await createCodeGrantPrompt({ factsOf: (code) => code === 'XMR_0_1' ? undefined : NET })(ORIGIN, generic, caller(), signal())).toEqual({ decision: 'remembered', groups: [] })
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0', 'r1']))
    expect(await createCodeGrantPrompt({ factsOf: (code) => code === 'XMR_0_1' ? undefined : NET })(ORIGIN, generic, caller(), signal())).toEqual({ decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] })
  })

  it('ignores an id that is no row of the question', async () => {
    askQuestion.mockResolvedValueOnce(pressed(2, ['r1', 'r9', 'ETH_NET_0_1:read']))
    expect(await createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), signal())).toEqual({ decision: 'remembered', groups: [{ code: 'ETH_NET_0_1', groups: ['read'] }] })
  })

  it('leaves the question unanswered for every way out, Escape included, and records no Not now for it', async () => {
    for (const result of [{ response: 0, checkboxChecked: false }, { response: 1, checkboxChecked: false }, { response: 7, checkboxChecked: false, clicked: true as const }]) {
      askQuestion.mockResolvedValueOnce(result)
      await expect(createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), signal())).rejects.toMatchObject({ code: 'closed' })
    }
  })

  it('hands the signal to the panel, so an abort withdraws the question', async () => {
    const controller = new AbortController()
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf })(ORIGIN, two, caller(), controller.signal)
    expect((askQuestion.mock.calls[0]?.[2] as { signal: AbortSignal }).signal.aborted).toBe(false)
    controller.abort()
    expect((askQuestion.mock.calls[0]?.[2] as { signal: AbortSignal }).signal.aborted).toBe(true)
  })
})

describe('createCodeGrantPrompt: connection levels', () => {
  it('asks the score providers about the connections but draws the question without waiting for them, so the time to draw says nothing about the providers', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    const refreshConnections = vi.fn(async () => await new Promise<void>(() => {}))
    const facts = vi.fn<FactsOf>(() => NET)
    await createCodeGrantPrompt({ factsOf: facts, refreshConnections })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(refreshConnections).toHaveBeenCalledWith(['ETH_NET_0_1'])
    expect(askQuestion).toHaveBeenCalledTimes(1)
    expect(facts).toHaveBeenCalled()
  })

  it('draws the level a refresh settled before the question, and the next question the one a slow refresh settled after', async () => {
    askQuestion.mockResolvedValue(pressed(0))
    let rated = false
    let settle: () => void = () => {}
    const refreshConnections = async (): Promise<void> => { await new Promise<void>((resolve) => { settle = () => { rated = true; resolve() } }) }
    const seen: boolean[] = []
    const facts: FactsOf = () => { seen.push(rated); return NET }
    const ask = createCodeGrantPrompt({ factsOf: facts, refreshConnections })
    await ask(ORIGIN, plan([['read', 2]]), caller(), signal())
    settle()
    await ask(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(seen).toEqual([false, true])
  })

  it('still asks when the refresh fails, and nothing it throws reaches the page', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, refreshConnections: async () => { throw new Error('down') } })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })

  it('still asks when the refresh throws before it returns a promise', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, refreshConnections: () => { throw new Error('down') } })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(askQuestion).toHaveBeenCalledTimes(1)
  })
})

describe('createCodeGrantPrompt: an ordinary website asking for the model', () => {
  const model = plan([['respond', 5]], 'LLM_0_1')
  const registered = (...origins: string[]) => (origin: string): boolean => origins.includes(origin)

  it('warns, and asks for a second press on both granting buttons, when the asker is not a registered site', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered() })(ORIGIN, model, caller(), signal())
    expect(specOf()).toMatchObject({ warning: true, buttons: ['Not now', 'Only this time', 'Allow on this site'], doublePress: [1, 2] })
    expect(specOf().message).toContain('ordinary website, not a Web3site')
    expect(specOf().detail).toContain('whatever its server sends')
    expect(specOf().doublePressNote).toBeDefined()
  })

  it('asks the question a Web3site always got when the asker is registered', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered(ORIGIN) })(ORIGIN, model, caller(), signal())
    expect(specOf()).not.toHaveProperty('warning')
    expect(specOf()).not.toHaveProperty('doublePress')
    expect(specOf()).not.toHaveProperty('detail')
  })

  it('treats an asker it cannot classify as a website, so the warning is never missing for want of a wiring', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf })(ORIGIN, model, caller(), signal())
    expect(specOf()).toMatchObject({ warning: true, doublePress: [1, 2] })
  })

  it('asks the classification of the origin the question names', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    const classify = vi.fn((_origin: string) => false)
    await createCodeGrantPrompt({ factsOf, isWeb3site: classify })(ORIGIN, model, caller(), signal())
    expect(classify).toHaveBeenCalledWith(ORIGIN)
  })

  it('leaves the question of any other code alone, for a website too', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0))
    await createCodeGrantPrompt({ factsOf, isWeb3site: registered() })(ORIGIN, plan([['read', 2]]), caller(), signal())
    expect(specOf()).not.toHaveProperty('warning')
    expect(specOf()).not.toHaveProperty('doublePress')
  })

  it('answers Only this time and Allow on this site as for any other question', async () => {
    const prompt = createCodeGrantPrompt({ factsOf, isWeb3site: registered() })
    askQuestion.mockResolvedValueOnce(pressed(1, ['r0']))
    expect(await prompt(ORIGIN, model, caller(), signal())).toEqual({ decision: 'this-time', groups: [{ code: 'LLM_0_1', groups: ['respond'] }] })
    askQuestion.mockResolvedValueOnce(pressed(2, ['r0']))
    expect(await prompt(ORIGIN, model, caller(), signal())).toEqual({ decision: 'remembered', groups: [{ code: 'LLM_0_1', groups: ['respond'] }] })
  })

  it('answers not-now for Not now', async () => {
    askQuestion.mockResolvedValueOnce(pressed(0, ['r0']))
    expect(await createCodeGrantPrompt({ factsOf, isWeb3site: registered() })(ORIGIN, model, caller(), signal())).toEqual({ decision: 'not-now', groups: [] })
  })
})
