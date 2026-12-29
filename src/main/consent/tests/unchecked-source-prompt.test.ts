import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { describeCapabilityGrant } from '../grant-prompt-render.js'
import { formatOriginForDisplay } from '../grant-prompt-origin.js'
import { grantKey } from '../broad-grants.js'
import { liveDoublePress } from '../../shell/question/question-rows.js'

// askAboutUncheckedSource asks through askQuestion, replaced first, as install-consent-prompt.test.ts does: the spec
// that reaches the panel and the way an answer is read are this suite's job; how the panel draws a spec is the shell's.

const askQuestion = vi.fn()
vi.mock('../../shell/question/ask-question.js', () => ({ askQuestion }))
const holdNavigation = vi.fn(() => () => {})
vi.mock('../../shell/navigation-hold.js', () => ({ holdNavigation }))

const { askAboutUncheckedSource, uncheckedSourceQuestion } = await import('../unchecked-source-prompt.js')
const { normaliseSpec, viewOf } = await import('../../shell/question/question-spec.js')

const GRANTS = [
  { key: grantKey('https.connect', ['*:*']), capability: 'https.connect', patterns: ['*:*'] },
  { key: grantKey('secrets', []), capability: 'secrets', patterns: [] }
] as const
const facts = (over: Partial<Parameters<typeof uncheckedSourceQuestion>[0]> = {}): Parameters<typeof uncheckedSourceQuestion>[0] =>
  ({ origin: 'https://pick.eth', name: 'pick.eth', server: 'pick.example.org', scheme: 'https', grants: GRANTS, ...over })
const NOT_NOW = 0
const LOAD = 1
const pressed = (response: number, chosen?: string[]): Record<string, unknown> => ({ response, checkboxChecked: false, clicked: true, ...(chosen === undefined ? {} : { chosen }) })

describe('uncheckedSourceQuestion', () => {
  it('is a guarded consent question that names the site and the server', () => {
    const spec = uncheckedSourceQuestion(facts())
    expect(spec.kind).toBe('consent')
    expect(spec.title).toBe('pick.eth now loads from its server')
    expect(spec.message).toBe('Orivon cannot check what pick.example.org sends, and the server can change it at any time. pick.eth holds permissions you gave it while its files were checked.')
    expect(spec.warning).toBe(true)
    expect(spec.guarded).toEqual([NOT_NOW, LOAD])
  })

  it('names the Ethereum node instead of a server when the node chose what the name points to', () => {
    const spec = uncheckedSourceQuestion(facts({ node: 'dRPC' }))
    expect(spec.title).toBe('pick.eth now loads what dRPC says')
    expect(spec.message).toBe('dRPC is an Ethereum node you use, and it does not prove its answers, so Orivon cannot tell that what it says pick.eth points to is what its owner chose. pick.eth holds permissions you gave it while its files were checked.')
    expect(spec.message).not.toContain('pick.example.org')
    expect(spec.buttons).toEqual(['Not now', 'Load what the node says'])
    expect(spec.choicesNote).toBe('Switch off what it should not keep when it loads what the node says.')
    expect(spec.guarded).toEqual([NOT_NOW, LOAD])
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.doublePress).toEqual([LOAD])
    expect(spec.doublePressNote).toBe('Press Load what the node says twice: it keeps every permission still switched on.')
  })

  it('names the installed name resolver instead of an Ethereum node when the resolver chose what the name points to', () => {
    const spec = uncheckedSourceQuestion(facts({ node: 'Fixture names', resolver: true }))
    expect(spec.title).toBe('pick.eth now loads what Fixture names says')
    expect(spec.message).toBe('Fixture names is a name resolver you installed, and it does not prove its answers, so Orivon cannot tell that what it says pick.eth points to is what its owner chose. pick.eth holds permissions you gave it while its files were checked.')
    expect(spec.message).not.toContain('Ethereum node')
    expect(spec.buttons).toEqual(['Not now', 'Load what the resolver says'])
    expect(spec.choicesNote).toBe('Switch off what it should not keep when it loads what the resolver says.')
    expect(spec.doublePressNote).toBe('Press Load what the resolver says twice: it keeps every permission still switched on.')
  })

  it('says a name resolver the build carries is carried by this browser, never one the person installed', () => {
    const spec = uncheckedSourceQuestion(facts({ node: "Orivon's ENS resolver", resolver: true, carried: true }))
    expect(spec.message).toContain("Orivon's ENS resolver is a name resolver this browser carries, and it does not prove its answers")
    expect(spec.message).not.toContain('you installed')
  })

  it('has two buttons, Not now first, and every way out answers Not now, which is where the focus starts', () => {
    const spec = uncheckedSourceQuestion(facts())
    expect(spec.buttons).toEqual(['Not now', 'Load from the server'])
    expect(spec.cancelId).toBe(NOT_NOW)
    expect(spec.focus).toBe(NOT_NOW)
  })

  it('asks about plain HTTP in one more sentence, and an https server in none', () => {
    const plain = 'It loads over plain HTTP, which anyone on the network can change.'
    expect(uncheckedSourceQuestion(facts({ scheme: 'http' })).message).toBe(`${uncheckedSourceQuestion(facts()).message} ${plain}`)
    expect(uncheckedSourceQuestion(facts()).message).not.toContain('HTTP')
  })

  it('has one switch per grant, on, in the grant icon and the grant wording, named by its position', () => {
    const { choices } = uncheckedSourceQuestion(facts())
    expect(choices).toHaveLength(2)
    for (const [index, grant] of GRANTS.entries()) {
      const summary = describeCapabilityGrant(grant.capability, grant.patterns)
      expect(choices?.[index]).toEqual({
        id: String(index),
        icon: grant.capability,
        message: summary.message,
        ...(summary.explanation === undefined ? {} : { detail: summary.explanation }),
        warning: true,
        on: true,
        risk: 'high'
      })
    }
  })

  it('makes Load a double press whatever the rows are, and Not now never one', () => {
    const spec = uncheckedSourceQuestion(facts())
    expect(spec.doublePress).toEqual([LOAD])
    expect(spec.doublePressNote).toBe('Press Load from the server twice: it keeps every permission still switched on.')
    expect(spec.guarded).toEqual([NOT_NOW, LOAD])
  })

  it('needs the second press when the only grant is a camera or a microphone, which the table calls medium', () => {
    for (const capability of ['media.camera', 'media.microphone'] as const) {
      const only = { key: grantKey(capability, []), capability, patterns: [] }
      const spec = uncheckedSourceQuestion(facts({ grants: [only] }))
      expect(spec.choices?.[0]?.risk).toBe('medium')
      expect(liveDoublePress(spec, undefined)).toEqual([LOAD])
      expect(liveDoublePress(spec, new Set(['0']))).toEqual([LOAD])
    }
  })

  it('keeps the second press with every row switched off, so it never depends on which rows are left', () => {
    expect(liveDoublePress(uncheckedSourceQuestion(facts()), new Set())).toEqual([LOAD])
  })

  it('styles a grant as a warning although its own wording does not, because it is broad', () => {
    expect(describeCapabilityGrant('secrets', []).warning).toBe(false)
    expect(uncheckedSourceQuestion(facts({ grants: [GRANTS[1]] })).choices?.[0]).toMatchObject({ warning: true, on: true })
  })

  it('says under the rows what switching one off does', () => {
    expect(uncheckedSourceQuestion(facts()).choicesNote).toBe('Switch off what it should not keep when it loads from the server.')
  })

  it('survives the panel\'s cleaning whole: every switch, every index and the origin header', () => {
    const spec = normaliseSpec(uncheckedSourceQuestion(facts({ scheme: 'http' })))
    expect(spec.choices?.map((choice) => choice.id)).toEqual(GRANTS.map((_, index) => String(index)))
    expect(spec.choices?.every((choice) => choice.on === true && choice.warning === true)).toBe(true)
    const view = viewOf('q1', spec)
    expect(view).toMatchObject({ cancelId: NOT_NOW, focus: NOT_NOW, guarded: [NOT_NOW, LOAD], warning: true })
    expect(view.origin).toBe(formatOriginForDisplay('https://pick.eth'))
  })
})

describe('the groups of standard codes it holds', () => {
  const OTHERS = [
    { key: 'use:CRYPTO_ACCESS_0_1:sign', words: 'Sign messages with your keys', detail: 'CRYPTO_ACCESS_0_1', risk: 9, icon: 'code-network' },
    { key: 'use:ETH_NET_0_1:broadcast', words: 'Send transactions', risk: 8, icon: 'code-network' }
  ]

  it('has a switch for each after the capability grants, on, with its words, its detail and its risk', () => {
    const { choices } = uncheckedSourceQuestion(facts({ others: OTHERS }))
    expect(choices).toHaveLength(GRANTS.length + OTHERS.length)
    expect(choices?.slice(GRANTS.length)).toEqual([
      { id: '2', icon: 'code-network', message: 'Sign messages with your keys', detail: 'CRYPTO_ACCESS_0_1', warning: true, on: true, risk: 'high' },
      { id: '3', icon: 'code-network', message: 'Send transactions', warning: true, on: true, risk: 'high' }
    ])
  })

  it('is asked for a site that holds only these, with no capability grant at all', () => {
    expect(uncheckedSourceQuestion(facts({ grants: [], others: OTHERS })).choices?.map((choice) => choice.id)).toEqual(['0', '1'])
  })

  it('names the ones switched off beside the capability grants, by key, and never keeps one it did not offer', async () => {
    askQuestion.mockReset()
    askQuestion.mockResolvedValueOnce(pressed(LOAD, ['0', '3', '9']))
    expect(await askAboutUncheckedSource(undefined, facts({ others: OTHERS }))).toEqual({
      load: true,
      kept: [GRANTS[0].key, OTHERS[1]?.key],
      dropped: [GRANTS[1].key, OTHERS[0]?.key]
    })
  })
})

describe('long keys', () => {
  it('are kept through the panel\'s cleaning, which cuts a long choice id', async () => {
    const hosts = Array.from({ length: 200 }, (_, i) => `host${i}.example.org:443`)
    const readable = ['https://app.example.org', 'https://wallet.example.org']
    const grants = [
      { key: grantKey('tcp.connect', hosts), capability: 'tcp.connect', patterns: hosts },
      { key: grantKey('web.context', readable), capability: 'web.context', patterns: readable }
    ] as const
    expect(grants.every((grant) => grant.key.length > 60)).toBe(true)
    const spec = normaliseSpec(uncheckedSourceQuestion(facts({ grants })))
    const ids = spec.choices?.map((choice) => choice.id) ?? []
    expect(new Set(ids).size).toBe(2)
    askQuestion.mockResolvedValueOnce(pressed(LOAD, ids))
    expect(await askAboutUncheckedSource(undefined, facts({ grants }))).toEqual({ load: true, kept: grants.map((grant) => grant.key), dropped: [] })
  })
})

describe('askAboutUncheckedSource', () => {
  beforeEach(() => { askQuestion.mockReset() })

  it('asks in the calling tab\'s panel, with the question', async () => {
    askQuestion.mockResolvedValueOnce(pressed(NOT_NOW))
    const contents = { id: 3 }
    await askAboutUncheckedSource({ contents: () => contents } as never, facts())
    expect(askQuestion.mock.calls[0]?.[0]).toEqual({ contents })
    expect(askQuestion.mock.calls[0]?.[1]).toEqual(uncheckedSourceQuestion(facts()))
  })

  it('loads and keeps every grant when the person presses Load with every switch on', async () => {
    askQuestion.mockResolvedValueOnce(pressed(LOAD, GRANTS.map((_, index) => String(index))))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: true, kept: GRANTS.map((grant) => grant.key), dropped: [] })
  })

  it('loads and names the grants switched off', async () => {
    askQuestion.mockResolvedValueOnce(pressed(LOAD, ['0']))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: true, kept: [GRANTS[0].key], dropped: [GRANTS[1].key] })
  })

  it('loads and keeps nothing when every switch is off, or when the answer names none', async () => {
    const everything = { load: true, kept: [], dropped: GRANTS.map((grant) => grant.key) }
    askQuestion.mockResolvedValueOnce(pressed(LOAD, []))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual(everything)
    askQuestion.mockResolvedValueOnce(pressed(LOAD))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual(everything)
  })

  it('never keeps a grant the question did not offer, even when the answer names one', async () => {
    askQuestion.mockResolvedValueOnce(pressed(LOAD, [GRANTS[1].key, '7', '0']))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: true, kept: [GRANTS[0].key], dropped: [GRANTS[1].key] })
  })

  it('does not load on Not now, and changes no grant', async () => {
    askQuestion.mockResolvedValueOnce(pressed(NOT_NOW, ['0', '1']))
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: false, kept: [], dropped: [] })
  })

  it('does not load for Escape, a closed tab, a navigation or an abort, which answer without a press', async () => {
    askQuestion.mockResolvedValueOnce({ response: NOT_NOW, checkboxChecked: false })
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: false, kept: [], dropped: [] })
    askQuestion.mockResolvedValueOnce({ response: LOAD, checkboxChecked: false, chosen: ['0', '1'] })
    expect(await askAboutUncheckedSource(undefined, facts())).toEqual({ load: false, kept: [], dropped: [] })
  })

  it('withdraws the question when the signal it was given aborts', async () => {
    askQuestion.mockResolvedValueOnce(pressed(NOT_NOW))
    const controller = new AbortController()
    await askAboutUncheckedSource(undefined, facts(), controller.signal)
    const given = (askQuestion.mock.calls[0]?.[2] as { signal: AbortSignal }).signal
    expect(given.aborted).toBe(false)
    controller.abort()
    expect(given.aborted).toBe(true)
  })
})

describe('askAboutUncheckedSource, about the page the tab shows', () => {
  class Tab extends EventEmitter {
    isDestroyed (): boolean { return false }
  }
  const SITE = 'https://pick.eth'
  /** A tab that is on `origin` until `leave` is called; the question panel closes as an Escape would when its signal aborts. */
  function rig () {
    const contents = new Tab()
    let now = SITE
    const caller = { window: () => undefined, stillOn: (origin: string) => origin === now, contents: () => contents }
    askQuestion.mockReset()
    holdNavigation.mockClear()
    return { contents, caller, leave: (to: string) => { now = to; contents.emit('did-navigate') } }
  }
  const pendingUntilAborted = async (_target: unknown, _spec: unknown, options: { signal?: AbortSignal }): Promise<Record<string, unknown>> =>
    await new Promise((resolve) => { options.signal?.addEventListener('abort', () => { resolve({ response: NOT_NOW, checkboxChecked: false }) }, { once: true }) })

  it('holds the tab where it is while the question is open, and lets go after it', async () => {
    const { caller, contents } = rig()
    const release = vi.fn()
    holdNavigation.mockReturnValueOnce(release)
    askQuestion.mockImplementationOnce(async () => { expect(release).not.toHaveBeenCalled(); return pressed(NOT_NOW) })
    await askAboutUncheckedSource(caller as never, facts())
    expect(holdNavigation).toHaveBeenCalledWith(contents)
    expect(release).toHaveBeenCalledTimes(1)
  })

  it('withdraws the question when the tab moves to another site, and loads nothing', async () => {
    const { caller, leave } = rig()
    askQuestion.mockImplementationOnce(pendingUntilAborted)
    const asked = askAboutUncheckedSource(caller as never, facts())
    leave('https://other.eth')
    expect(await asked).toEqual({ load: false, kept: [], dropped: [] })
    expect((askQuestion.mock.calls[0]?.[2] as { signal: AbortSignal }).signal.aborted).toBe(true)
  })

  it('stays open when the tab shows a new page of the same site, which is what its own reload is', async () => {
    const { caller, leave, contents } = rig()
    askQuestion.mockImplementationOnce(pendingUntilAborted)
    const asked = askAboutUncheckedSource(caller as never, facts())
    leave(SITE)
    expect((askQuestion.mock.calls[0]?.[2] as { signal: AbortSignal }).signal.aborted).toBe(false)
    contents.emit('destroyed')
    expect(await asked).toEqual({ load: false, kept: [], dropped: [] })
  })

  it('loads nothing for a press that arrives after the tab left the site', async () => {
    const { caller, leave } = rig()
    askQuestion.mockImplementationOnce(async () => { leave('https://other.eth'); return pressed(LOAD, ['0', '1']) })
    expect(await askAboutUncheckedSource(caller as never, facts())).toEqual({ load: false, kept: [], dropped: [] })
  })

  it('stops watching the tab once it is answered', async () => {
    const { caller, contents } = rig()
    askQuestion.mockResolvedValueOnce(pressed(NOT_NOW))
    await askAboutUncheckedSource(caller as never, facts())
    expect(contents.listenerCount('did-navigate')).toBe(0)
    expect(contents.listenerCount('destroyed')).toBe(0)
  })
})
