import { describe, expect, it, vi } from 'vitest'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { createStandardRegistry } from '../../../../standards/registry.js'
import type { BuiltinEnvironment } from '../../builtin-providers/environment.js'
import type { ProviderContext, ServedParties } from '../../standard-router.js'
import { ProxyInside } from '../../../route/public-read/connection-watch.js'
import { MAX_PAGE_TEXT } from '../limits.js'
import type { ReadRoad } from '../../../route/public-read/proxy-road.js'
import { createWebFetch, PROXY_WORDS, WEB_FETCH_CODE, type PersonsAnswer, type ReadQuestion, type WebFetchHost } from '../web-fetch-provider.js'
import { fakeWeb, type FakeWeb } from './page-support.js'

const NOW = 5_000_000
const SITE = 'https://app.example'
const AGENT = 'integration:https://agent.example#helper'
const registry = createStandardRegistry(OFFICIAL_MODULES)
const module = OFFICIAL_MODULES.find((candidate) => candidate.code === WEB_FETCH_CODE)!

const context = (): ProviderContext => ({ depth: 1, deadlineAt: NOW + 30_000, signal: new AbortController().signal })

function setup (parties: (ctx: ProviderContext) => ServedParties | undefined = () => ({ caller: AGENT }), answer: PersonsAnswer | ((question: ReadQuestion, signal: AbortSignal) => Promise<PersonsAnswer>) = 'allow') {
  const web: FakeWeb = fakeWeb()
  const questions: ReadQuestion[] = []
  const routes: Array<string | undefined> = []
  const senders: Array<number | undefined> = []
  const host: WebFetchHost = {
    route: (routeOrigin, sender) => { routes.push(routeOrigin); senders.push(sender); return { fence: web.host.fence, send: web.host.send } },
    ask: async (question, signal) => {
      questions.push(question)
      return typeof answer === 'function' ? await answer(question, signal) : answer
    }
  }
  const env: BuiltinEnvironment = { now: () => NOW, partiesOf: parties, routedApp: () => false }
  const fetcher = createWebFetch({ env, host })
  const call = async (url: unknown, ctx: ProviderContext = context()): Promise<unknown> => await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', [url], ctx)
  return { web, questions, routes, senders, fetcher, call }
}

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('the reads counted by the road they took', () => {
  const read = async (road: ReadRoad | undefined, serve: (web: FakeWeb) => void = (web) => { web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } }) }) => {
    const web = fakeWeb()
    serve(web)
    const host: WebFetchHost = { route: () => ({ fence: web.host.fence, send: web.host.send, road: () => road }), ask: async () => 'allow' }
    const fetcher = createWebFetch({ env: { now: () => NOW, partiesOf: () => ({ caller: AGENT }), routedApp: () => false }, host })
    return fetcher
  }

  it('counts a read that ended in a page on the road of its request, and states the counts in the report beside the reads', async () => {
    const fetcher = await read('pinned')
    await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], context())
    expect(fetcher.report().roads).toEqual({ pinned: 1 })
    expect(Object.keys(fetcher.report())).toEqual(['answers', 'reads', 'roads'])
  })

  it('counts a read that failed on the road its request had taken, a refused proxy included, and a read that sent no request on none', async () => {
    const refused = await read('inside-proxy', (web) => { web.serve('https://pages.example/a', new ProxyInside()) })
    expect(await codeOf(refused.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], context()))).toBe('unavailable')
    expect(refused.report().roads).toEqual({ 'inside-proxy': 1 })
    const invalid = await read(undefined)
    expect(await codeOf(invalid.provider.call(WEB_FETCH_CODE, 'fetchText', ['http://pages.example/a'], context()))).toBe('invalid')
    expect(invalid.report().roads).toEqual({})
  })

  it('counts nothing for a route that does not say its road, and states no host, address or url in the counts', async () => {
    const { call, fetcher, web } = setup()
    web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
    await call('https://pages.example/a')
    expect(fetcher.report().roads).toEqual({})
    const counted = await read('pinned')
    await counted.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], context())
    expect(JSON.stringify(counted.report().roads)).not.toMatch(/example|93\.|https/)
  })
})

describe('WEB_FETCH_0_1 answered by the browser', () => {
  it('is a core provider of the one code, named for the person, with no integration able to stand in', () => {
    const { fetcher } = setup()
    expect(fetcher.provider.codes).toEqual([WEB_FETCH_CODE])
    expect(registry.isCoreAnswered(WEB_FETCH_CODE)).toBe(true)
  })

  it('asks the person with the address in full, then answers a page that passes the module', async () => {
    const { web, questions, call } = setup()
    web.serve('https://pages.example/a?q=1', { body: '<html><body><h1>Hello</h1></body></html>' })
    const answer = await call('https://pages.example/a?q=1#frag')
    expect(questions).toHaveLength(1)
    expect(questions[0]!.caller).toBe(AGENT)
    expect(questions[0]!.url.href).toBe('https://pages.example/a?q=1')
    expect(answer).toMatchObject({ url: 'https://pages.example/a?q=1', status: 200, truncated: false, trust: 'untrusted' })
    expect(registry.checkResult(WEB_FETCH_CODE, 'fetchText', answer).ok).toBe(true)
  })

  it('takes the route of the page the call came from, and of the caller alone when no page did', async () => {
    let sender: number | undefined = 7
    const { web, senders, call } = setup(() => ({ caller: AGENT, ...(sender === undefined ? {} : { sender }) }))
    web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
    await call('https://pages.example/a')
    sender = undefined
    await call('https://pages.example/a')
    expect(senders).toEqual([7, undefined])
  })

  it('does not ask again for the same website by the same caller, and asks for another website, or another caller', async () => {
    let caller = AGENT
    const { web, questions, call } = setup(() => ({ caller }))
    for (const url of ['https://pages.example/a', 'https://pages.example/b', 'https://other.example/', 'https://pages.example:443/c']) web.serve(url.replace(':443', ''), { body: 'x', headers: { 'content-type': 'text/plain' } })
    await call('https://pages.example/a')
    await call('https://pages.example/b')
    await call('https://pages.example:443/c')
    expect(questions.map((question) => question.url.origin)).toEqual(['https://pages.example'])
    await call('https://other.example/')
    caller = 'integration:https://second.example#helper'
    await call('https://pages.example/a')
    expect(questions.map((question) => `${question.caller} ${question.url.origin}`)).toEqual([
      `${AGENT} https://pages.example`, `${AGENT} https://other.example`, 'integration:https://second.example#helper https://pages.example'
    ])
  })

  it('answers denied and sends nothing when the person says no, and remembers the no', async () => {
    const { web, questions, call, fetcher } = setup(undefined, 'refuse')
    web.serve('https://pages.example/a', { body: 'x' })
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(questions).toHaveLength(1)
    expect(web.sent).toEqual([])
    expect(fetcher.answers.get(AGENT, 'https://pages.example')).toBe('deny')
  })

  it('answers denied for a question that went away, and asks the next time', async () => {
    const { web, questions, call, fetcher } = setup(undefined, 'dismissed')
    web.serve('https://pages.example/a', { body: 'x' })
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(questions).toHaveLength(2)
    expect(fetcher.answers.get(AGENT, 'https://pages.example')).toBeUndefined()
    expect(web.sent).toEqual([])
  })

  it('asks again for the read still waiting when the read that asked is cancelled, and lets it go on', async () => {
    const asks: Array<(answer: PersonsAnswer) => void> = []
    const { web, questions, fetcher } = setup(undefined, async (_question, signal) => await new Promise<PersonsAnswer>((resolve) => {
      asks.push(resolve)
      signal.addEventListener('abort', () => { resolve('dismissed') })
    }))
    web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
    const read = async (cancel: AbortSignal): Promise<unknown> => await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], { ...context(), signal: cancel })
    const first = new AbortController()
    const refused = expect(read(first.signal)).rejects.toThrow()
    const second = read(new AbortController().signal)
    await vi.waitFor(() => { expect(questions).toHaveLength(1) })
    first.abort()
    await refused
    await vi.waitFor(() => { expect(questions).toHaveLength(2) })
    asks[1]?.('allow')
    await expect(second).resolves.toBeDefined()
  })

  it('asks once when two reads of a website are waiting on the same question, and both go on when it is allowed', async () => {
    let release!: (answer: PersonsAnswer) => void
    const { web, questions, call } = setup(undefined, async () => await new Promise<PersonsAnswer>((resolve) => { release = resolve }))
    web.serve('https://pages.example/a', { body: 'a', headers: { 'content-type': 'text/plain' } })
    web.serve('https://pages.example/b', { body: 'b', headers: { 'content-type': 'text/plain' } })
    const first = call('https://pages.example/a')
    const second = call('https://pages.example/b')
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(questions).toHaveLength(1)
    release('allow')
    expect(await first).toMatchObject({ text: 'a' })
    expect(await second).toMatchObject({ text: 'b' })
    expect(questions).toHaveLength(1)
  })

  it('asks again for a website a redirect leads to, and nothing is sent to it when the answer is no', async () => {
    const { web, questions, call } = setup(undefined, async (question) => question.url.origin === 'https://pages.example' ? 'allow' : 'refuse')
    web.serve('https://pages.example/a', { status: 302, headers: { location: 'https://elsewhere.example/b' } })
    web.serve('https://elsewhere.example/b', { body: 'x' })
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(questions.map((question) => question.url.origin)).toEqual(['https://pages.example', 'https://elsewhere.example'])
    expect(web.sent.map((sent) => sent.url)).toEqual(['https://pages.example/a'])
  })

  it('refuses every address the module lists as invalid before it asks anyone', async () => {
    const { web, questions, call } = setup()
    const refusals = module.behaviour!.vectors!.filter((vector) => vector.expect.kind === 'error' && !vector.live)
    expect(refusals.length).toBeGreaterThanOrEqual(10)
    for (const vector of refusals) {
      expect(await codeOf(call(vector.args[0])), String(vector.args[0])).toBe((vector.expect as { code: string }).code)
    }
    expect(questions).toEqual([])
    expect(web.sent).toEqual([])
  })

  it('refuses what is not a string without asking', async () => {
    const { questions, call } = setup()
    for (const value of [undefined, null, 5, {}, ['https://pages.example/']]) expect(await codeOf(call(value))).toBe('invalid')
    expect(questions).toEqual([])
  })

  it('answers every failure in words that say nothing of why', async () => {
    const { web, call } = setup()
    web.resolve('nas.example', ['192.168.1.5'])
    web.resolve('gone.example', new Error('ENOTFOUND gone.example'))
    const messages: string[] = []
    for (const url of ['https://nas.example/', 'https://gone.example/', 'https://127.0.0.1/', 'http://pages.example/']) {
      try { await call(url) } catch (error) { messages.push((error as Error).message) }
    }
    expect(messages).toHaveLength(4)
    expect(messages.join(' ')).not.toMatch(/192\.168|ENOTFOUND|nas\.example|gone\.example|127\.0\.0\.1/)
    expect(messages[0]).toBe(messages[1])
  })

  it('answers a read refused for its proxy in words that name the setting and nothing of the proxy, and counts it for the report without an address', async () => {
    const { web, call, fetcher } = setup()
    web.serve('https://pages.example/private?token=SECRET', new ProxyInside())
    const failure = await call('https://pages.example/private?token=SECRET').catch((error: unknown) => error as { code: string, message: string })
    expect(failure).toMatchObject({ code: 'unavailable', message: PROXY_WORDS })
    expect(PROXY_WORDS).toMatch(/proxy/)
    expect(PROXY_WORDS).not.toMatch(/\d+\.\d+|:\d{2,5}/)
    expect(fetcher.report().reads).toEqual([{ caller: 'integration:helper', origin: 'https://pages.example', reads: 1, outcomes: { proxy: 1 }, bytes: 0 }])
    expect(JSON.stringify([fetcher.report(), fetcher.record.entries()])).not.toMatch(/SECRET|private/)
    web.resolve('nas.example', ['192.168.1.5'])
    expect(await call('https://nas.example/').catch((error: unknown) => (error as { message: string }).message), 'the other refusals keep their own, general words').not.toBe(PROXY_WORDS)
  })

  it('reads by the route of the party the chain serves, and of the caller when none', async () => {
    const { web, routes, call } = setup((ctx) => ({ caller: AGENT, onBehalfOf: SITE }))
    web.serve('https://pages.example/a', { body: 'x' })
    await call('https://pages.example/a')
    expect(routes).toEqual([SITE])
    const alone = setup(() => ({ caller: AGENT }))
    alone.web.serve('https://pages.example/a', { body: 'x' })
    await alone.call('https://pages.example/a')
    expect(alone.routes).toEqual(['https://agent.example'])
  })

  it('asks in the tab the call began in', async () => {
    const tab = setup(() => ({ caller: AGENT, sender: 7 }))
    tab.web.serve('https://pages.example/a', { body: 'x' })
    await tab.call('https://pages.example/a')
    expect(tab.questions[0]).toMatchObject({ sender: 7 })
    const none = setup()
    none.web.serve('https://pages.example/a', { body: 'x' })
    await none.call('https://pages.example/a')
    expect(none.questions[0]!.sender).toBeUndefined()
  })

  it('answers unavailable for a call the router did not hand out, and for a function it does not have', async () => {
    const { call, fetcher } = setup(() => undefined)
    expect(await codeOf(call('https://pages.example/a'))).toBe('unavailable')
    const ok = setup()
    expect(await codeOf(ok.fetcher.provider.call(WEB_FETCH_CODE, 'fetchBinary', ['https://pages.example/a'], context()))).toBe('unavailable')
    expect(fetcher.record.entries()).toEqual([])
  })

  it('answers a page of a size it cannot carry as the most it carries, marked truncated', async () => {
    const { web, call } = setup()
    web.serve('https://pages.example/long', { headers: { 'content-type': 'text/plain' }, body: 'z'.repeat(MAX_PAGE_TEXT * 2) })
    const answer = await call('https://pages.example/long') as { text: string, truncated: boolean }
    expect(answer.truncated).toBe(true)
    expect(answer.text).toHaveLength(MAX_PAGE_TEXT)
    expect(registry.checkResult(WEB_FETCH_CODE, 'fetchText', answer).ok).toBe(true)
  })

  describe('what is kept for the report', () => {
    it('records each read by caller, website, outcome and size, and never an address past the website or any content', async () => {
      const { web, call, fetcher } = setup()
      web.serve('https://pages.example/private/path?token=SECRET', { body: '<p>secret page content</p>' })
      await call('https://pages.example/private/path?token=SECRET')
      await codeOf(call('https://127.0.0.1/'))
      const { reads, answers } = fetcher.report()
      const everything = JSON.stringify({ reads, answers, entries: fetcher.record.entries() })
      expect(everything).not.toMatch(/SECRET|secret page|private\/path|127\.0\.0\.1/)
      expect(reads.map((read) => [read.caller, read.origin, read.outcomes])).toEqual([['integration:helper', '-', { 'not-public': 1 }], ['integration:helper', 'https://pages.example', { read: 1 }]])
      expect(answers).toMatchObject({ allowed: 1 })
      const outcomes = fetcher.record.entries().map((entry) => entry.outcome)
      expect(outcomes).toEqual(['read', 'not-public'])
      expect(fetcher.record.entries()[0]).toMatchObject({ status: 200, bytes: expect.any(Number) })
    })

    it('forgets what names a site, in the answers and in the record, and the reads of a span of the history', async () => {
      const { web, call, fetcher } = setup()
      web.serve('https://pages.example/a', { body: 'x' })
      web.serve('https://other.example/a', { body: 'x' })
      await call('https://pages.example/a')
      await call('https://other.example/a')
      fetcher.forgetReads(NOW, NOW)
      expect(fetcher.record.entries()).toEqual([])
      await call('https://pages.example/a')
      fetcher.forgetSite('https://pages.example')
      expect(fetcher.answers.get(AGENT, 'https://pages.example')).toBeUndefined()
      expect(fetcher.answers.get(AGENT, 'https://other.example')).toBe('allow')
      expect(fetcher.record.entries()).toEqual([])
      fetcher.forgetAnswers()
      expect(fetcher.answers.counts().allowed).toBe(0)
    })

    it('records a read that was denied, with no size', async () => {
      const { web, call, fetcher } = setup(undefined, 'refuse')
      web.serve('https://pages.example/a', { body: 'x' })
      await codeOf(call('https://pages.example/a'))
      expect(fetcher.record.entries()).toEqual([expect.objectContaining({ outcome: 'denied', origin: 'https://pages.example', bytes: 0 })])
    })
  })
})

describe('WEB_FETCH_0_1 answered for a site that asks for itself', () => {
  const OTHER_SITE = 'https://second.example'
  const OWN_AGENT = 'integration:https://app.example#helper'

  it('asks as the site, keeps its yes by the site and the website, and asks again for another website, another site, and the integration the site offers', async () => {
    let caller = SITE
    const { web, questions, call, fetcher } = setup(() => ({ caller }))
    web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
    web.serve('https://other.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
    await call('https://pages.example/a')
    await call('https://pages.example/a')
    expect(questions.map((question) => `${question.caller} ${question.url.origin}`)).toEqual([`${SITE} https://pages.example`])
    await call('https://other.example/a')
    caller = OTHER_SITE
    await call('https://pages.example/a')
    caller = OWN_AGENT
    await call('https://pages.example/a')
    expect(questions.map((question) => `${question.caller} ${question.url.origin}`)).toEqual([
      `${SITE} https://pages.example`, `${SITE} https://other.example`, `${OTHER_SITE} https://pages.example`, `${OWN_AGENT} https://pages.example`
    ])
    expect(fetcher.answers.get(SITE, 'https://pages.example')).toBe('allow')
    expect(fetcher.answers.get(OWN_AGENT, 'https://other.example')).toBeUndefined()
  })

  it('answers denied and sends nothing when the person says no to a site, and does not ask that site about that website again', async () => {
    const { web, questions, call, fetcher } = setup(() => ({ caller: SITE }), 'refuse')
    web.serve('https://pages.example/a', { body: 'x' })
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    expect(await codeOf(call('https://pages.example/b'))).toBe('denied')
    expect(questions).toHaveLength(1)
    expect(web.sent).toEqual([])
    expect(fetcher.answers.get(SITE, 'https://pages.example')).toBe('deny')
  })

  it('answers a question that went away as denied, and asks the site again the next time', async () => {
    let answer: PersonsAnswer = 'dismissed'
    const { web, questions, call } = setup(() => ({ caller: SITE }), async () => await Promise.resolve(answer))
    web.serve('https://pages.example/a', { body: 'x' })
    expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
    answer = 'allow'
    expect(await codeOf(call('https://pages.example/a'))).toBe('resolved')
    expect(questions).toHaveLength(2)
  })

  it('reads by the route of the site itself', async () => {
    const { web, routes, call } = setup(() => ({ caller: SITE }))
    web.serve('https://pages.example/a', { body: 'x' })
    await call('https://pages.example/a')
    expect(routes).toEqual([SITE])
  })

  it('records the read as a site\'s, without the site\'s origin, and forgets it with the site\'s data', async () => {
    const { web, call, fetcher } = setup(() => ({ caller: SITE }))
    web.serve('https://pages.example/a', { body: 'x' })
    await call('https://pages.example/a')
    expect(fetcher.report().reads).toEqual([{ caller: 'site', origin: 'https://pages.example', reads: 1, outcomes: { read: 1 }, bytes: expect.any(Number) }])
    expect(JSON.stringify(fetcher.report())).not.toContain('app.example')
    fetcher.forgetSite(SITE)
    expect(fetcher.answers.get(SITE, 'https://pages.example')).toBeUndefined()
    expect(fetcher.record.entries()).toEqual([])
  })

  it('forgets a site\'s answer when the website it read is cleared, and not the answer of another site for another website', async () => {
    let caller = SITE
    const { web, call, fetcher } = setup(() => ({ caller }))
    web.serve('https://pages.example/a', { body: 'x' })
    web.serve('https://other.example/a', { body: 'x' })
    await call('https://pages.example/a')
    await call('https://other.example/a')
    caller = OTHER_SITE
    await call('https://other.example/a')
    fetcher.forgetSite('https://pages.example')
    expect(fetcher.answers.get(SITE, 'https://pages.example')).toBeUndefined()
    expect(fetcher.answers.get(SITE, 'https://other.example')).toBe('allow')
    expect(fetcher.answers.get(OTHER_SITE, 'https://other.example')).toBe('allow')
  })

  describe('when the person refuses every website the site asks about', () => {
    const everyWebsite = (...origins: string[]) => async (question: ReadQuestion): Promise<PersonsAnswer> => origins.includes(question.url.origin) ? 'refuse-all' : 'allow'

    it('refuses that website and every other the site asks about, with no question and nothing sent', async () => {
      const { web, questions, call, fetcher } = setup(() => ({ caller: SITE }), everyWebsite('https://pages.example'))
      for (const url of ['https://pages.example/a', 'https://other.example/a', 'https://third.example/a']) web.serve(url, { body: 'x' })
      expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
      expect(await codeOf(call('https://other.example/a'))).toBe('denied')
      expect(await codeOf(call('https://third.example/a'))).toBe('denied')
      expect(questions.map((question) => question.url.origin), 'the first question was the only one').toEqual(['https://pages.example'])
      expect(web.sent).toEqual([])
      expect(fetcher.answers.refusesAll(SITE)).toBe(true)
      expect(fetcher.record.entries().map((entry) => [entry.caller, entry.origin, entry.outcome])).toEqual([
        [SITE, 'https://pages.example', 'denied'], [SITE, 'https://other.example', 'denied'], [SITE, 'https://third.example', 'denied']
      ])
    })

    it('still reads a website the site was already allowed, and leaves the file of answers as it was', async () => {
      const kept: unknown[] = []
      let file: unknown
      const storage = { load: () => file, save: (value: unknown) => { file = value; kept.push(value) }, setAside: () => {} }
      const web: FakeWeb = fakeWeb()
      const answer = everyWebsite('https://pages.example')
      const host: WebFetchHost = { route: () => ({ fence: web.host.fence, send: web.host.send }), ask: async (question) => await answer(question) }
      const fetcher = createWebFetch({ env: { now: () => NOW, partiesOf: () => ({ caller: SITE }), routedApp: () => false }, host, storage })
      fetcher.answers.allow(SITE, 'https://other.example')
      const written = kept.length
      web.serve('https://pages.example/a', { body: 'x' })
      web.serve('https://other.example/a', { body: 'y', headers: { 'content-type': 'text/plain' } })
      expect(await codeOf(fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], context()))).toBe('denied')
      expect(await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://other.example/a'], context())).toMatchObject({ text: 'y' })
      expect(kept.length, 'a refusal is not written').toBe(written)
    })

    it('asks another site, an integration and an AI agent as before', async () => {
      let caller = SITE
      const { web, questions, call, fetcher } = setup(() => ({ caller }), everyWebsite('https://pages.example'))
      web.serve('https://pages.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
      web.serve('https://other.example/a', { body: 'x', headers: { 'content-type': 'text/plain' } })
      expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
      caller = 'https://second.example'
      expect(await codeOf(call('https://other.example/a'))).toBe('resolved')
      caller = AGENT
      expect(await codeOf(call('https://other.example/a'))).toBe('resolved')
      expect(questions.map((question) => question.caller)).toEqual([SITE, 'https://second.example', AGENT])
      expect(fetcher.answers.refusesAll('https://second.example')).toBe(false)
    })

    it('ends the questions the site has waiting, which are then refused without being shown', async () => {
      const shown: string[] = []
      const ended: string[] = []
      const releases = new Map<string, (answer: PersonsAnswer) => void>()
      const { web, call } = setup(() => ({ caller: SITE }), async (question, signal) => {
        shown.push(question.url.origin)
        return await new Promise<PersonsAnswer>((resolve) => {
          releases.set(question.url.origin, resolve)
          signal.addEventListener('abort', () => { ended.push(question.url.origin); resolve('dismissed') })
        })
      })
      for (const url of ['https://one.example/a', 'https://two.example/a', 'https://three.example/a']) web.serve(url, { body: 'x' })
      const reads = ['https://one.example/a', 'https://two.example/a', 'https://three.example/a'].map(async (url) => await codeOf(call(url)))
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(shown, 'the host is asked for each; it queues them').toHaveLength(3)
      releases.get('https://one.example')!('refuse-all')
      expect(await Promise.all(reads)).toEqual(['denied', 'denied', 'denied'])
      expect(ended.sort(), 'the other two questions were ended, and the first was answered').toEqual(['https://three.example', 'https://two.example'])
      expect(web.sent).toEqual([])
    })

    it('treats the third answer from anyone but a site as a no for that website alone', async () => {
      const { web, questions, call, fetcher } = setup(undefined, 'refuse-all')
      web.serve('https://pages.example/a', { body: 'x' })
      web.serve('https://other.example/a', { body: 'x' })
      expect(await codeOf(call('https://pages.example/a'))).toBe('denied')
      expect(fetcher.answers.refusesAll(AGENT)).toBe(false)
      expect(fetcher.answers.get(AGENT, 'https://pages.example')).toBe('deny')
      expect(await codeOf(call('https://other.example/a'))).toBe('denied')
      expect(questions.map((question) => question.url.origin), 'the integration is asked about each website').toEqual(['https://pages.example', 'https://other.example'])
    })

    it('counts the refusal for the report, with no website and no site, and forgets it with the site', async () => {
      const { web, call, fetcher } = setup(() => ({ caller: SITE }), everyWebsite('https://pages.example'))
      web.serve('https://pages.example/a', { body: 'x' })
      await codeOf(call('https://pages.example/a'))
      expect(fetcher.report().answers).toEqual({ allowed: 0, unreadable: 0, blocked: false, refusedAll: 1 })
      expect(JSON.stringify(fetcher.report().answers)).not.toMatch(/example/)
      fetcher.forgetSite(SITE)
      expect(fetcher.report().answers.refusedAll).toBe(0)
      expect(fetcher.answers.refusesAll(SITE)).toBe(false)
    })

    it('forgets it with every answer the person gave', async () => {
      const { web, call, fetcher } = setup(() => ({ caller: SITE }), everyWebsite('https://pages.example'))
      web.serve('https://pages.example/a', { body: 'x' })
      await codeOf(call('https://pages.example/a'))
      fetcher.forgetAnswers()
      expect(fetcher.answers.refusesAll(SITE)).toBe(false)
    })
  })

  it('judges the address of a site\'s read as any caller\'s: nothing reaches this computer or a local network, and nothing is asked first for an address refused as written', async () => {
    const { questions, call, fetcher } = setup(() => ({ caller: SITE }))
    for (const address of ['https://127.0.0.1/', 'https://localhost/', 'https://[::1]/', 'http://pages.example/', 'https://user:pw@pages.example/', 'https://pages.example:8443/']) {
      expect(await codeOf(call(address)), address).toBe('invalid')
    }
    expect(questions).toEqual([])
    expect(fetcher.record.entries().map((entry) => entry.caller)).toEqual(Array(6).fill(SITE))
  })
})

