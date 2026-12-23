// Who is asked for a proxy's sign-in, over which tab, how often, and to whom the answer is given.

import { describe, expect, it, vi } from 'vitest'
import type { Credentials } from '../auth-queue.js'
import { ProxySignIns } from '../proxy-sign-ins.js'
import type { ProxyAnswer, ProxyAsk, ProxyServer, ProxySignInDeps } from '../proxy-sign-ins.js'

const CORP: ProxyServer = { transport: 'http', host: 'proxy.corp', port: 3128, kind: 'basic', realm: 'corp' }
const RIGHT: Credentials = { username: 'ann', password: 'right' }

interface Sheet { readonly tab: string, readonly server: ProxyServer, readonly first: boolean, readonly username: string, readonly end: (answer: Credentials | null | undefined) => void, gone: boolean }

interface World {
  readonly signIns: ProxySignIns<string>
  readonly sheets: Sheet[]
  readonly log: string[]
  waiting: string[]
  front: string
  given: number
  renewed: number
  readonly asks: boolean[]
}

function world (waiting: string[] = [], attempt?: ProxySignInDeps<string>['attempt']): World {
  const sheets: Sheet[] = []
  const log: string[] = []
  const w: Omit<World, 'signIns'> & { signIns?: ProxySignIns<string> } = { sheets, log, waiting, front: waiting[0] ?? '', given: 0, renewed: 0, asks: [] }
  w.signIns = new ProxySignIns<string>({
    waitingTab: (besides, others = []) => [...w.waiting, ...others].filter((tab) => tab !== besides).sort((a, b) => Number(b === w.front) - Number(a === w.front))[0],
    same: (one, other) => one === other,
    inFront: (tab) => tab === w.front,
    raise: (tab, server, first, username, done) => {
      const sheet: Sheet = { tab, server, first, username, end: done, gone: false }
      sheets.push(sheet)
      return () => { sheet.gone = true }
    },
    ...(attempt === undefined ? {} : { attempt }),
    changed: () => { w.asks.push(w.signIns?.asks() ?? false) },
    given: () => { w.given += 1 },
    renewed: () => { w.renewed += 1 },
    log: (line) => { log.push(line) }
  })
  return w as World
}

const own = (ask: Partial<ProxyAsk<string>> = {}): ProxyAsk<string> => ({ server: CORP, from: 'own', ...ask })
const NONE: ProxyAnswer = { none: 'unanswered' }
/** The state of a promise now: its value, or `waiting`. */
async function now (answer: Promise<ProxyAnswer>): Promise<ProxyAnswer | 'waiting'> {
  return await Promise.race([answer, new Promise<'waiting'>((resolve) => { setImmediate(() => { resolve('waiting') }) })])
}

describe('one question a proxy', () => {
  it('is asked over the tab that waits, the one in front first, and answers everybody who met the proxy', async () => {
    const w = world(['behind', 'front'])
    w.front = 'front'
    const all = [w.signIns.ask(own()), w.signIns.ask(own()), w.signIns.ask(own({ from: 'node' })), w.signIns.ask({ server: CORP, from: 'page', tab: 'page' })]
    expect(w.sheets).toMatchObject([{ tab: 'front', server: CORP, first: true, username: '' }])
    w.sheets[0]?.end(RIGHT)
    expect(await Promise.all(all)).toEqual(all.map(() => ({ ...RIGHT, revision: 1 })))
    expect(await w.signIns.ask(own())).toEqual({ ...RIGHT, revision: 1 })
    expect(w.sheets).toHaveLength(1)
    expect(w.given).toBe(1)
  })

  it('is not asked while no tab waits: the request ends, and Orivon knows the proxy still asks', async () => {
    const w = world()
    expect(await w.signIns.ask(own())).toEqual(NONE)
    expect(await w.signIns.ask(own({ from: 'node' }))).toEqual(NONE)
    expect(w.sheets).toEqual([])
    expect(w.signIns.asks()).toBe(true)
    expect(w.asks).toEqual([true])
  })

  it('is asked over a page\'s own tab when the page itself met the proxy, which says nothing of Orivon\'s own requests', async () => {
    const w = world()
    const answer = w.signIns.ask({ server: CORP, from: 'page', tab: 'news', opened: true })
    expect(w.sheets).toMatchObject([{ tab: 'news' }])
    expect(w.signIns.asks()).toBe(false)
    w.sheets[0]?.end(RIGHT)
    expect(await answer).toMatchObject(RIGHT)
  })

  it('goes to the tab in front when the person opens a page there while the sheet is over one behind', async () => {
    const w = world(['first'])
    const answer = w.signIns.ask(own())
    w.waiting = ['second', 'first']
    w.front = 'second'
    expect(w.signIns.pageLoading(true), 'nothing went unanswered: the question is up').toBe(false)
    expect(w.sheets.map(({ tab, gone }) => [tab, gone])).toEqual([['first', true], ['second', false]])
    expect(w.signIns.asks(), 'it asks still, with its question up').toBe(true)
    // The sheet that was taken away says nothing any more.
    w.sheets[0]?.end(null)
    expect(await now(answer)).toBe('waiting')
    w.sheets[1]?.end(RIGHT)
    expect(await answer).toMatchObject(RIGHT)
  })

  it('goes to another waiting tab when its own is closed, and ends when there is none', async () => {
    const w = world(['one', 'two'])
    const answer = w.signIns.ask(own())
    w.sheets[0]?.end(undefined)
    expect(w.sheets.map(({ tab }) => tab)).toEqual(['one', 'two'])
    w.waiting = []
    w.signIns.tabChanged('two', false)
    expect(await answer).toEqual(NONE)
    expect(w.sheets[1]?.gone).toBe(true)
    // Nobody turned it away: the next page that waits is asked over.
    w.waiting = ['three']
    void w.signIns.ask(own())
    expect(w.sheets.at(-1)?.tab).toBe('three')
  })

  it('is given up on when no tab can show it', async () => {
    let raised = 0
    const signIns = new ProxySignIns<string>({ waitingTab: (besides) => besides === 'one' ? 'two' : 'one', same: (one, other) => one === other, inFront: () => true, raise: (_tab, _server, _first, _username, done) => { raised += 1; done(undefined); return () => {} }, changed: () => {}, given: () => {}, renewed: () => {}, log: () => {} })
    expect(await signIns.ask(own())).toEqual(NONE)
    expect(raised).toBe(5)
  })

  it('takes away the sheet that is up after one that ended at once', () => {
    const gone: string[] = []
    const signIns = new ProxySignIns<string>({ waitingTab: (besides) => besides === 'one' ? 'two' : besides === undefined ? 'one' : undefined, same: (one, other) => one === other, inFront: () => true, raise: (tab, _server, _first, _username, done) => { if (tab === 'one') done(undefined); return () => { gone.push(tab) } }, changed: () => {}, given: () => {}, renewed: () => {}, log: () => {} })
    void signIns.ask(own())
    signIns.proxyMoved()
    expect(gone).toEqual(['two'])
  })

  it('comes to a tab whose own page waits for it when the person looks at that one, and to no tab that waits for nothing', async () => {
    const w = world(['site.eth'])
    const mine = w.signIns.ask(own())
    const news = w.signIns.ask({ server: CORP, from: 'page', tab: 'news' })
    w.front = 'idle'
    w.signIns.tabShown('idle', false)
    expect(w.sheets).toHaveLength(1)
    w.front = 'news'
    w.signIns.tabShown('news', false)
    expect(w.sheets.map(({ tab, gone }) => [tab, gone])).toEqual([['site.eth', true], ['news', false]])
    // The tab it was first over is closed: the page that waits keeps the question.
    w.waiting = []
    w.sheets[1]?.end(RIGHT)
    expect(await Promise.all([mine, news])).toMatchObject([RIGHT, RIGHT])
  })

  it('goes on over a page that waits when the tab it was over shows another, and what that tab asked for is over', async () => {
    const w = world()
    const left = w.signIns.ask({ server: CORP, from: 'page', tab: 'left', opened: true })
    const stays = w.signIns.ask({ server: CORP, from: 'page', tab: 'stays' })
    w.signIns.tabChanged('left', false)
    expect(await left).toEqual(NONE)
    expect(w.sheets.map(({ tab, gone }) => [tab, gone])).toEqual([['left', true], ['stays', false]])
    w.sheets[1]?.end(RIGHT)
    expect(await stays).toMatchObject(RIGHT)
  })

  it('stays over a tab whose own page failed for want of it, though the request of the page before is over', async () => {
    const w = world(['site.eth'])
    const mine = w.signIns.ask(own())
    const before = w.signIns.ask({ server: CORP, from: 'page', tab: 'site.eth' })
    w.signIns.tabChanged('site.eth', true)
    expect(await before).toEqual(NONE)
    expect(w.sheets).toMatchObject([{ gone: false }])
    w.sheets[0]?.end(RIGHT)
    expect(await mine).toMatchObject(RIGHT)
  })
})

describe('a proxy the person turned away', () => {
  it('raises no sheet for any request until a page is opened, and then asks once more', async () => {
    const w = world(['tab'])
    const first = w.signIns.ask(own())
    w.sheets[0]?.end(null)
    expect(await first).toEqual(NONE)
    for (const from of ['own', 'node'] as const) expect(await w.signIns.ask(own({ from }))).toEqual(NONE)
    expect(await w.signIns.ask({ server: CORP, from: 'page', tab: 'other', opened: false })).toEqual(NONE)
    expect(w.sheets).toHaveLength(1)
    expect(w.signIns.asks()).toBe(true)
    expect(w.signIns.pageLoading(true)).toBe(true)
    void w.signIns.ask(own())
    expect(w.sheets).toHaveLength(2)
  })

  it('is not asked about again because a page loaded itself again', async () => {
    const w = world(['tab'])
    const first = w.signIns.ask(own())
    w.sheets[0]?.end(null)
    await first
    expect(w.signIns.pageLoading(false), 'it went unanswered, so its requests are made again').toBe(true)
    expect(await w.signIns.ask(own())).toEqual(NONE)
    expect(await w.signIns.ask({ server: CORP, from: 'page', tab: 'tab', opened: false })).toEqual(NONE)
    expect(w.sheets).toHaveLength(1)
  })

  it('stops counting as one that asks once a page loads and nothing meets it', async () => {
    const w = world()
    await w.signIns.ask(own({ from: 'node' }))
    expect(w.signIns.asks()).toBe(true)
    expect(w.signIns.pageLoading(false)).toBe(true)
    expect(w.signIns.asks()).toBe(false)
    expect(w.signIns.pageLoading(false)).toBe(false)
  })

  it('is one proxy whatever realm it names: turning it away is not undone by another', async () => {
    const w = world(['tab'])
    const first = w.signIns.ask(own({ from: 'node' }))
    expect(await w.signIns.ask(own({ from: 'node', server: { ...CORP, realm: 'made up' } })), 'no second sheet beside the first').toEqual(NONE)
    w.sheets[0]?.end(null)
    await first
    expect(await w.signIns.ask(own({ from: 'node', server: { ...CORP, realm: 'made up' } }))).toEqual(NONE)
    expect(w.sheets).toHaveLength(1)
  })

  it('asks again over a page the person opens that meets it itself', () => {
    const w = world(['tab'])
    void w.signIns.ask(own())
    w.sheets[0]?.end(null)
    void w.signIns.ask({ server: CORP, from: 'page', tab: 'news', opened: true })
    expect(w.sheets.at(-1)?.tab).toBe('news')
  })
})

describe('an answer the proxy refuses', () => {
  it('is forgotten, and asked for again with its username, once for everybody it failed', async () => {
    const w = world(['tab'])
    const first = [w.signIns.ask(own()), w.signIns.ask(own())]
    w.sheets[0]?.end({ username: 'ann', password: 'wrong' })
    await Promise.all(first)
    const again = [w.signIns.ask(own({ tried: 1 })), w.signIns.ask(own({ tried: 1 }))]
    // One that had not asked yet does not get the refused one: a password tried over and over locks an account.
    const newcomer = w.signIns.ask(own())
    expect(await now(newcomer)).toBe('waiting')
    expect(w.sheets).toHaveLength(2)
    expect(w.sheets[1]).toMatchObject({ first: false, username: 'ann' })
    w.sheets[1]?.end(RIGHT)
    expect(await Promise.all([...again, newcomer])).toEqual(Array.from({ length: 3 }, () => ({ ...RIGHT, revision: 2 })))
    // A request that was given the first one and hears of its refusal only now gets the second.
    expect(await w.signIns.ask(own({ tried: 1 }))).toEqual({ ...RIGHT, revision: 2 })
  })

  it('never loops: each refusal waits for the person, and turning it away ends it', async () => {
    const w = world(['tab'])
    for (let round = 0; round < 4; round += 1) {
      const answer = w.signIns.ask(own(round === 0 ? {} : { tried: round }))
      expect(w.sheets).toHaveLength(round + 1)
      w.sheets[round]?.end({ username: 'ann', password: `wrong ${String(round)}` })
      expect(await answer).toMatchObject({ revision: round + 1 })
    }
    const last = w.signIns.ask(own({ tried: 4 }))
    w.sheets[4]?.end(null)
    expect(await last).toEqual(NONE)
    expect(await w.signIns.ask(own())).toEqual(NONE)
    expect(w.sheets).toHaveLength(5)
  })

  it('stands when only a node says so and the browser uses it: the proxy refuses that connection', async () => {
    const w = world(['tab'])
    const answer = w.signIns.ask(own())
    w.sheets[0]?.end(RIGHT)
    await answer
    expect(await w.signIns.ask(own({ from: 'node', tried: 1 }))).toEqual({ none: 'stands' })
    expect(await w.signIns.ask(own())).toMatchObject(RIGHT)
    expect(w.sheets).toHaveLength(1)
  })

  it('is believed of a node that alone has used it', () => {
    const w = world(['tab'])
    void w.signIns.ask(own({ from: 'node' }))
    w.sheets[0]?.end(RIGHT)
    void w.signIns.ask(own({ from: 'node', tried: 1 }))
    expect(w.sheets).toHaveLength(2)
  })
})

describe('to whom an answer is given', () => {
  it.each([
    ['another host', { host: 'proxy.evil' }],
    ['another port', { port: 3129 }],
    ['another realm', { realm: 'guests' }],
    ['a weaker kind', { kind: 'digest' }],
    ['the same proxy reached another way', { transport: 'https' }]
  ] as Array<[string, Partial<ProxyServer>]>)('not to %s: that one is asked about by its own name', async (_what, other) => {
    const w = world(['tab'])
    const answer = w.signIns.ask(own())
    w.sheets[0]?.end(RIGHT)
    await answer
    const server = { ...CORP, ...other }
    for (const from of ['own', 'node'] as const) expect(await now(w.signIns.ask({ server, from }))).toBe('waiting')
    expect(await w.signIns.ask({ server, from: 'own', knownOnly: true })).toEqual(NONE)
    expect(w.sheets.map((sheet) => sheet.server)).toEqual([CORP, server])
    expect(await w.signIns.ask(own({ server: { ...CORP, host: 'PROXY.corp', kind: 'Basic' } }))).toMatchObject(RIGHT)
  })

  it('to nobody once it was refused, even to one that wants only what is known; and whoever keeps it is told', async () => {
    const w = world(['tab'])
    const answer = w.signIns.ask(own())
    w.sheets[0]?.end(RIGHT)
    await answer
    expect(w.renewed).toBe(1)
    expect(await w.signIns.ask(own({ knownOnly: true, tried: 1 }))).toEqual(NONE)
    expect(w.renewed).toBe(2)
    expect(await w.signIns.ask(own({ knownOnly: true })), 'the refused one is not sent again').toEqual(NONE)
  })

  it('to those who wait, and not kept, where it could not be told how the proxy is reached', async () => {
    const w = world(['tab'])
    const server = { ...CORP, transport: 'unknown' as const }
    const answer = w.signIns.ask(own({ server }))
    w.sheets[0]?.end(RIGHT)
    expect(await answer).toMatchObject(RIGHT)
    for (const transport of ['unknown', 'http', 'https'] as const) expect(await w.signIns.ask(own({ server: { ...CORP, transport }, knownOnly: true }))).toEqual(NONE)
  })

  it('no more, of a proxy reached over TLS, once the system\'s moved: the next settings may name its host in the clear', async () => {
    const w = world(['tab'])
    const server = { ...CORP, transport: 'https' as const }
    const answer = w.signIns.ask(own({ server }))
    w.sheets[0]?.end(RIGHT)
    await answer
    expect(await w.signIns.ask(own({ server, knownOnly: true }))).toMatchObject(RIGHT)
    w.signIns.proxyMoved()
    expect(await w.signIns.ask(own({ server, knownOnly: true }))).toEqual(NONE)
  })

  it('to one that wants only what is known, without a question', async () => {
    const w = world(['tab'])
    expect(await w.signIns.ask(own({ knownOnly: true }))).toEqual(NONE)
    expect([w.sheets, w.asks]).toEqual([[], []])
    const answer = w.signIns.ask(own())
    w.sheets[0]?.end(RIGHT)
    await answer
    expect(await w.signIns.ask(own({ knownOnly: true }))).toMatchObject(RIGHT)
  })

  it('still to its own proxy after the system\'s moved, while the questions of the old one end', async () => {
    const w = world(['tab'])
    const known = w.signIns.ask(own())
    w.sheets[0]?.end(RIGHT)
    await known
    const other = { ...CORP, host: 'other.corp' }
    const open = w.signIns.ask(own({ server: other }))
    w.signIns.proxyMoved()
    expect(await open).toEqual(NONE)
    expect(w.sheets[1]?.gone).toBe(true)
    expect(w.signIns.asks()).toBe(false)
    expect(await w.signIns.ask(own())).toMatchObject(RIGHT)
  })
})

describe('what is written down', () => {
  it('names no proxy, realm, username or password', async () => {
    const w = world(['tab'])
    const spies = (['log', 'info', 'warn', 'error'] as const).map((level) => vi.spyOn(console, level).mockImplementation(() => {}))
    const first = w.signIns.ask(own())
    w.sheets[0]?.end(null)
    await first
    w.signIns.pageLoading(true)
    const second = w.signIns.ask(own())
    w.sheets[1]?.end(RIGHT)
    await second
    expect(w.log).toEqual(["the system's proxy asks for a sign-in", "the sign-in to the system's proxy was turned away", "the system's proxy asks for a sign-in", "a sign-in to the system's proxy was given"])
    for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore() }
  })
})

describe('an answer nobody has tried yet', () => {
  const URL_OF_IT = 'https://server.test/'
  /** A world whose trials end with the words of `say`, one after another. */
  function trying (waiting: string[]): { w: World, tried: Array<{ readonly server: ProxyServer, readonly answer: Credentials, readonly url: string }>, ended: () => boolean, say: (word: 'taken' | 'refused' | undefined) => Promise<void> } {
    const tried: Array<{ readonly server: ProxyServer, readonly answer: Credentials, readonly url: string }> = []
    let end: (word: 'taken' | 'refused' | undefined) => void = () => {}
    let last: AbortSignal | undefined
    const w = world(waiting, async (server, answer, url, moved) => { tried.push({ server, answer, url }); last = moved; return await new Promise((resolve) => { end = resolve }) })
    return { w, tried, ended: () => last?.aborted === true, say: async (word) => { end(word); await new Promise((resolve) => { setImmediate(resolve) }) } }
  }
  const met = (ask: Partial<ProxyAsk<string>> = {}): ProxyAsk<string> => own({ url: URL_OF_IT, ...ask })

  it('is tried by one request, however many pages, requests and nodes wait, and a refused one reaches none of them', async () => {
    const { w, tried, say } = trying(['site.eth'])
    const all = [...Array.from({ length: 20 }, async () => await w.signIns.ask(met())), w.signIns.ask({ server: CORP, from: 'page', tab: 'news', url: URL_OF_IT }), w.signIns.ask(own({ from: 'node' }))]
    w.sheets[0]?.end({ username: 'ann', password: 'typo' })
    expect(tried).toEqual([{ server: CORP, answer: { username: 'ann', password: 'typo' }, url: URL_OF_IT }])
    // More arrive before the proxy has said anything.
    all.push(w.signIns.ask(met()))
    expect(await w.signIns.ask(met({ knownOnly: true }))).toEqual(NONE)
    expect(await Promise.all(all.map(now))).toEqual(all.map(() => 'waiting'))
    await say('refused')
    expect(await Promise.all(all.map(now)), 'they wait for the next answer').toEqual(all.map(() => 'waiting'))
    expect(w.sheets.slice(1)).toMatchObject([{ first: false, username: 'ann' }])
    expect([w.given, w.renewed, w.signIns.asks()]).toEqual([0, 0, true])
    w.sheets[1]?.end(RIGHT)
    await say('taken')
    expect(await Promise.all(all)).toEqual(all.map(() => ({ ...RIGHT, revision: 1, taken: true })))
    expect(tried).toHaveLength(2)
    expect([w.given, w.renewed, w.signIns.asks()]).toEqual([1, 1, false])
  })

  it('is given to everybody when the proxy says nothing of it in time', async () => {
    const { w, say } = trying(['site.eth'])
    const all = [w.signIns.ask(met()), w.signIns.ask(met())]
    w.sheets[0]?.end(RIGHT)
    await say(undefined)
    expect(await Promise.all(all)).toEqual(all.map(() => ({ ...RIGHT, revision: 1 })))
    expect(w.given).toBe(1)
  })

  it('stands, once the proxy took it, whatever it says to a node', async () => {
    const { w, say } = trying(['site.eth'])
    const node = w.signIns.ask(met({ from: 'node' }))
    w.sheets[0]?.end(RIGHT)
    await say('taken')
    await node
    expect(await w.signIns.ask(met({ from: 'node', tried: 1 }))).toEqual({ none: 'stands' })
  })

  it('raises no sheet while it is tried, and a page that goes meanwhile is out of it', async () => {
    const { w, say } = trying(['site.eth'])
    const left = w.signIns.ask({ server: CORP, from: 'page', tab: 'left', opened: true, url: URL_OF_IT })
    const stays = w.signIns.ask(met())
    w.sheets[0]?.end(RIGHT)
    w.front = 'site.eth'
    w.signIns.tabShown('site.eth', true)
    w.signIns.tabChanged('left', false)
    expect(w.signIns.pageLoading(true)).toBe(false)
    expect(await left).toEqual(NONE)
    expect(w.sheets).toHaveLength(1)
    await say('taken')
    expect(await stays).toMatchObject(RIGHT)
  })

  it('goes to nobody when the system\'s proxy moved before the word came', async () => {
    const { w, say, ended } = trying(['site.eth'])
    const answer = w.signIns.ask(met())
    w.sheets[0]?.end(RIGHT)
    expect(ended()).toBe(false)
    w.signIns.proxyMoved()
    expect(ended(), 'the trial itself ends too').toBe(true)
    expect(await answer).toEqual(NONE)
    await say('taken')
    expect(await w.signIns.ask(met({ knownOnly: true }))).toEqual(NONE)
    expect(w.given).toBe(0)
  })

  it('is asked for no more when it was refused and no page waits by then', async () => {
    const { w, say } = trying(['site.eth'])
    const answer = w.signIns.ask(met())
    w.sheets[0]?.end(RIGHT)
    w.waiting = []
    await say('refused')
    expect(await answer).toEqual(NONE)
    expect(w.sheets).toHaveLength(1)
  })
})

describe('a proxy that names another realm each time', () => {
  it('fills nothing: what is remembered of it stays bounded, and it is one question for the person', async () => {
    const w = world()
    for (let at = 0; at < 2_000; at += 1) await w.signIns.ask(own({ server: { ...CORP, realm: `${String(at)}${'x'.repeat(1_000)}` } }))
    const { unanswered } = w.signIns as unknown as { unanswered: ReadonlySet<string> }
    expect(unanswered.size).toBeLessThanOrEqual(100)
  })
})
