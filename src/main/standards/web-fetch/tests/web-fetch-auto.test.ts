// What the question "Read a web page?" does for an AI agent the person put in Auto: it is not asked, the page is read after every other check, and nothing is kept
// of the answer, so Manual asks about the same website; a refusal the person gave stays. In every other mode, and for a site, the question is asked as ever.
import { describe, expect, it } from 'vitest'
import { AGENT, ASKING_MODES, modeFake } from '../../../agent-floor/tests/mode-fake.test-helpers.js'
import type { BuiltinEnvironment } from '../../builtin-providers/environment.js'
import { createWebFetch, WEB_FETCH_CODE } from '../web-fetch-provider.js'
import type { PersonsAnswer, ReadQuestion, WebFetchHost } from '../web-fetch-provider.js'
import { fakeWeb } from './page-support.js'

const NOW = 5_000_000
const SITE = 'site:https://app.example'
const PAGE = 'https://pages.example/a'

function rig (mode: Parameters<typeof modeFake>[0], answer: PersonsAnswer = 'allow') {
  const web = fakeWeb()
  web.serve(PAGE, { body: 'page text', headers: { 'content-type': 'text/plain' } })
  web.serve('https://pages.example/b', { body: 'second page', headers: { 'content-type': 'text/plain' } })
  const fake = modeFake(mode)
  const questions: ReadQuestion[] = []
  const host: WebFetchHost = {
    route: () => ({ fence: web.host.fence, send: web.host.send }),
    ask: async (question) => { questions.push(question); return answer },
    answeredByMode: fake.answeredBy
  }
  let caller = AGENT
  const env: BuiltinEnvironment = { now: () => NOW, partiesOf: () => ({ caller }), routedApp: () => false }
  const fetcher = createWebFetch({ env, host })
  const read = async (url: string): Promise<unknown> => await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', [url], { depth: 1, deadlineAt: NOW + 30_000, signal: new AbortController().signal })
  return { web, fake, questions, fetcher, read, as: (next: string) => { caller = next } }
}

async function codeOf (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('Read a web page? for an agent in Auto', () => {
  it('is not asked, reads the page, and puts the question to the mode once, under its word', async () => {
    const { read, questions, fake } = rig('auto')
    expect(await read(PAGE)).toMatchObject({ status: 200, text: 'page text' })
    expect(questions).toEqual([])
    expect(fake.asked).toEqual([{ caller: AGENT, question: 'website-read' }])
  })

  it('keeps nothing of the answer: the website is in no answer and no count, and asks once the agent is in Manual', async () => {
    const { read, questions, fetcher, fake } = rig('auto')
    await read(PAGE)
    expect(fetcher.answers.get(AGENT, 'https://pages.example')).toBeUndefined()
    expect(fetcher.answers.counts()).toEqual({ allowed: 0, unreadable: 0, blocked: false, refusedAll: 0 })
    fake.mode = 'manual'
    await read(PAGE)
    expect(questions.map((question) => question.url.origin)).toEqual(['https://pages.example'])
  })

  it('is asked of the mode for each read, since nothing was kept, and each is counted', async () => {
    const { read, fake } = rig('auto')
    await read(PAGE)
    await read('https://pages.example/b')
    expect(fake.asked.map((each) => each.question)).toEqual(['website-read', 'website-read'])
  })

  it('counts one question for a read that follows a redirect inside the website', async () => {
    const { read, web, fake } = rig('auto')
    web.serve(PAGE, { status: 302, headers: { location: 'https://pages.example/b' } })
    expect(await read(PAGE)).toMatchObject({ text: 'second page' })
    expect(fake.asked).toHaveLength(1)
  })

  it('counts a question for a website a redirect leads to, which is another website', async () => {
    const { read, web, fake, questions } = rig('auto')
    web.serve(PAGE, { status: 302, headers: { location: 'https://elsewhere.example/b' } })
    web.serve('https://elsewhere.example/b', { body: 'other', headers: { 'content-type': 'text/plain' } })
    expect(await read(PAGE)).toMatchObject({ text: 'other' })
    expect(fake.asked).toHaveLength(2)
    expect(questions).toEqual([])
  })

  it('still refuses a website the person refused, with no question and nothing sent', async () => {
    const { read, questions, fake, web } = rig('manual', 'refuse')
    expect(await codeOf(read(PAGE))).toBe('denied')
    expect(questions).toHaveLength(1)
    fake.mode = 'auto'
    fake.asked.length = 0
    expect(await codeOf(read(PAGE))).toBe('denied')
    expect(questions).toHaveLength(1)
    expect(fake.asked).toEqual([])
    expect(web.sent).toEqual([])
  })

  it('still reads a website the person allowed in Manual, and does not count it as an answer of the mode', async () => {
    const { read, fake } = rig('manual')
    await read(PAGE)
    fake.mode = 'auto'
    fake.asked.length = 0
    expect(await read(PAGE)).toMatchObject({ status: 200 })
    expect(fake.asked).toEqual([])
  })
})

describe('Read a web page? where the mode does not answer it', () => {
  it.each(ASKING_MODES)('asks for an agent in %s, and a no sends nothing', async (mode) => {
    const { read, questions, web } = rig(mode, 'refuse')
    expect(await codeOf(read(PAGE))).toBe('denied')
    expect(questions.map((question) => question.url.href)).toEqual([PAGE])
    expect(web.sent).toEqual([])
  })

  it('asks for a site, whichever mode an agent is in, and keeps its yes under the site', async () => {
    const { read, questions, fetcher, as } = rig('auto')
    as(SITE)
    expect(await read(PAGE)).toMatchObject({ status: 200 })
    expect(questions.map((question) => question.caller)).toEqual([SITE])
    expect(fetcher.answers.get(SITE, 'https://pages.example')).toBe('allow')
  })

  it('asks as it always did when no way to be answered is given', async () => {
    const web = fakeWeb()
    web.serve(PAGE, { body: 'x', headers: { 'content-type': 'text/plain' } })
    const questions: ReadQuestion[] = []
    const fetcher = createWebFetch({ env: { now: () => NOW, partiesOf: () => ({ caller: AGENT }), routedApp: () => false }, host: { route: () => ({ fence: web.host.fence, send: web.host.send }), ask: async (question) => { questions.push(question); return 'allow' } } })
    await fetcher.provider.call(WEB_FETCH_CODE, 'fetchText', [PAGE], { depth: 1, deadlineAt: NOW + 30_000, signal: new AbortController().signal })
    expect(questions).toHaveLength(1)
  })
})
