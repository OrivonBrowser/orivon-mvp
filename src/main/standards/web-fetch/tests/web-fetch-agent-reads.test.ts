import { describe, expect, it } from 'vitest'
import { createAgentReads } from '../../../agent-floor/reads.js'
import type { AgentReads, ComposedQuestion, ReadAnswer } from '../../../agent-floor/reads.js'
import type { BuiltinEnvironment } from '../../builtin-providers/environment.js'
import type { ProviderContext, ServedParties } from '../../standard-router.js'
import { createWebFetch, WEB_FETCH_CODE } from '../web-fetch-provider.js'
import type { PersonsAnswer, ReadQuestion, WebFetchHost } from '../web-fetch-provider.js'
import { fakeWeb } from './page-support.js'

const NOW = 5_000_000
const AGENT = 'integration:https://agent.example#helper'
const OTHER = 'integration:https://other.example#helper'
const FETCH = { code: WEB_FETCH_CODE, fn: 'fetchText' }
const context = (): ProviderContext => ({ depth: 1, deadlineAt: NOW + 30_000, signal: new AbortController().signal })

interface Rig {
  readonly web: ReturnType<typeof fakeWeb>
  readonly websites: ReadQuestion[]
  readonly composed: ComposedQuestion[]
  /** The questions in the order the person met them: `website`, then `address`. */
  readonly order: string[]
  readonly reads: AgentReads
  call: (url: unknown, ctx?: ProviderContext) => Promise<unknown>
}

function setup (parties: ServedParties = { caller: AGENT, sender: 9 }, composedAnswer: ReadAnswer = 'allow', websiteAnswer: PersonsAnswer = 'allow', withReads = true): Rig {
  const web = fakeWeb()
  const websites: ReadQuestion[] = []
  const composed: ComposedQuestion[] = []
  const order: string[] = []
  const reads = createAgentReads({ now: () => NOW, builtIn: () => false, ask: async (question) => { order.push('address'); composed.push(question); return composedAnswer } })
  const host: WebFetchHost = {
    route: () => ({ fence: web.host.fence, send: web.host.send }),
    ask: async (question) => { order.push('website'); websites.push(question); return websiteAnswer }
  }
  const env: BuiltinEnvironment = { now: () => NOW, partiesOf: () => parties, routedApp: () => false, isAgent: (principal) => principal === AGENT, ...(withReads ? { agentReads: reads } : {}) }
  const fetcher = createWebFetch({ env, host })
  return { web, websites, composed, order, reads, call: async (url, ctx = context()) => await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', [url], ctx) }
}

async function failure (promise: Promise<unknown>): Promise<{ code: string, message: string }> {
  try {
    await promise
  } catch (error) {
    const { code, message } = error as { code: string, message: string }
    return { code, message }
  }
  throw new Error('the call was answered')
}

describe('WEB_FETCH_0_1 read for an AI agent', () => {
  it('reads an address it was shown without a second question: the link of a page it read, resolved against that page', async () => {
    const rig = setup()
    rig.web.serve('https://pages.example/start', { body: '<html><body><a href="/next?page=2">next</a></body></html>' })
    rig.web.serve('https://pages.example/next?page=2', { body: 'second page', headers: { 'content-type': 'text/plain' } })
    const first = await rig.call('https://pages.example/start') as { text: string }
    expect(first.text).toContain('https://pages.example/next?page=2')
    expect(rig.composed, 'the first address is the agent\'s own, so it was asked about').toHaveLength(1)
    rig.reads.heard(AGENT, FETCH, first)
    expect(await rig.call('https://Pages.example:443/next?page=2#top')).toMatchObject({ text: 'second page' })
    expect(rig.composed).toHaveLength(1)
    expect(rig.websites, 'the website was asked about once, as for any caller').toHaveLength(1)
  })

  it('asks about an address it composed, with the address in full, after the website, and sends nothing until the answer', async () => {
    const rig = setup()
    rig.web.serve('https://pages.example/log?d=the-secret', { body: 'ok', headers: { 'content-type': 'text/plain' } })
    expect(await rig.call('https://pages.example/log?d=the-secret#x')).toMatchObject({ text: 'ok' })
    expect(rig.order).toEqual(['website', 'address'])
    expect(rig.websites.map((question) => question.url.href)).toEqual(['https://pages.example/log?d=the-secret'])
    expect(rig.composed).toEqual([{ caller: AGENT, kind: 'page', shown: 'https://pages.example/log?d=the-secret', target: 'https://pages.example', sender: 9 }])
  })

  it('answers the call\'s ordinary refusal and sends nothing when the person refuses the address, whatever the website was allowed', async () => {
    const rig = setup(undefined, 'refuse')
    rig.web.serve('https://pages.example/log?d=the-secret', { body: 'ok' })
    expect(await failure(rig.call('https://pages.example/log?d=the-secret'))).toEqual({ code: 'denied', message: 'this page was not allowed' })
    expect(rig.web.sent).toEqual([])
    expect(rig.web.looked, 'nothing was looked up either').toEqual([])
  })

  it('does not ask about the address when the website was refused, and asks about the address after the website is known', async () => {
    const refused = setup(undefined, 'allow', 'refuse')
    expect(await failure(refused.call('https://pages.example/a'))).toMatchObject({ code: 'denied' })
    expect(refused.composed).toEqual([])
  })

  it('asks again for the same composed address, since an allow once is for that read only', async () => {
    const rig = setup()
    rig.web.serve('https://pages.example/a?d=1', { body: 'ok', headers: { 'content-type': 'text/plain' } })
    await rig.call('https://pages.example/a?d=1')
    await rig.call('https://pages.example/a?d=1')
    expect(rig.composed).toHaveLength(2)
  })

  it('ends the read as cancelled, sending nothing, when the call ended while the question was open', async () => {
    const controller = new AbortController()
    const web = fakeWeb()
    const reads = createAgentReads({ now: () => NOW, builtIn: () => false, ask: async () => { controller.abort(); return 'dismissed' } })
    const env: BuiltinEnvironment = { now: () => NOW, partiesOf: () => ({ caller: AGENT }), routedApp: () => false, isAgent: () => true, agentReads: reads }
    const fetcher = createWebFetch({ env, host: { route: () => ({ fence: web.host.fence, send: web.host.send }), ask: async () => 'allow' } })
    web.serve('https://pages.example/a', { body: 'x' })
    const outcome = await failure(fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a'], { ...context(), signal: controller.signal }))
    expect(outcome.code).toBe('unavailable')
    expect(web.sent).toEqual([])
    expect(fetcher.record.summary()).toEqual([expect.objectContaining({ outcomes: { cancelled: 1 } })])
    expect(reads.counts().closed).toEqual({ page: 1 })
  })

  it('asks about the address the agent named and not about where a redirect of the website leads inside it or beyond', async () => {
    const rig = setup(undefined, 'allow', 'allow')
    rig.web.serve('https://pages.example/go?d=1', { status: 302, headers: { location: 'https://pages.example/landed?x=2' }, body: '' })
    rig.web.serve('https://pages.example/landed?x=2', { body: 'landed', headers: { 'content-type': 'text/plain' } })
    expect(await rig.call('https://pages.example/go?d=1')).toMatchObject({ url: 'https://pages.example/landed?x=2', text: 'landed' })
    expect(rig.composed.map((question) => question.shown)).toEqual(['https://pages.example/go?d=1'])
  })

  it('reads the final address of a page the agent was shown, so that address is shown to it afterwards', async () => {
    const rig = setup()
    rig.web.serve('https://pages.example/go?d=1', { status: 302, headers: { location: 'https://pages.example/landed?x=2' }, body: '' })
    rig.web.serve('https://pages.example/landed?x=2', { body: 'landed', headers: { 'content-type': 'text/plain' } })
    const answer = await rig.call('https://pages.example/go?d=1')
    rig.reads.heard(AGENT, FETCH, answer)
    await rig.call('https://pages.example/landed?x=2')
    expect(rig.composed).toHaveLength(1)
  })

  it('serves the agent a chain makes on its behalf: the party the chain serves is the one whose record is read', async () => {
    const rig = setup({ caller: OTHER, onBehalfOf: AGENT })
    rig.reads.heard(AGENT, FETCH, { url: 'https://pages.example/', text: 'link (https://pages.example/known)' })
    rig.web.serve('https://pages.example/known', { body: 'known', headers: { 'content-type': 'text/plain' } })
    rig.web.serve('https://pages.example/composed?d=1', { body: 'composed', headers: { 'content-type': 'text/plain' } })
    await rig.call('https://pages.example/known')
    expect(rig.composed).toEqual([])
    await rig.call('https://pages.example/composed?d=1')
    expect(rig.composed.map((question) => question.shown)).toEqual(['https://pages.example/composed?d=1'])
  })

  it('keeps today\'s rule for every other caller: only the website is asked about, however composed the address is', async () => {
    const rig = setup({ caller: OTHER })
    rig.web.serve('https://pages.example/log?d=the-secret', { body: 'ok', headers: { 'content-type': 'text/plain' } })
    expect(await rig.call('https://pages.example/log?d=the-secret')).toMatchObject({ text: 'ok' })
    expect(rig.composed).toEqual([])
    expect(rig.websites).toHaveLength(1)
  })

  it('keeps today\'s rule when the browser has made no record, and for a caller that is not told apart as an agent', async () => {
    const rig = setup(undefined, 'allow', 'allow', false)
    rig.web.serve('https://pages.example/a?d=1', { body: 'ok', headers: { 'content-type': 'text/plain' } })
    expect(await rig.call('https://pages.example/a?d=1')).toMatchObject({ text: 'ok' })
    expect(rig.composed).toEqual([])
  })

  it('counts a refused address in the record of reads as its own word, and never keeps the address', async () => {
    const web = fakeWeb()
    const reads = createAgentReads({ now: () => NOW, builtIn: () => false, ask: async () => 'refuse' })
    const env: BuiltinEnvironment = { now: () => NOW, partiesOf: () => ({ caller: AGENT }), routedApp: () => false, isAgent: () => true, agentReads: reads }
    const fetcher = createWebFetch({ env, host: { route: () => ({ fence: web.host.fence, send: web.host.send }), ask: async () => 'allow' } })
    await failure(fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', ['https://pages.example/a?d=secret'], context()))
    expect(fetcher.record.summary()).toEqual([expect.objectContaining({ origin: 'https://pages.example', outcomes: { 'address-refused': 1 } })])
    expect(JSON.stringify(fetcher.report())).not.toContain('secret')
  })
})
