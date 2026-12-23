// Who is asked for a proxy's sign-in, over which tab, how often, and to whom the answer is given.

import { describe, expect, it, vi } from 'vitest'
import type { Credentials } from '../auth-queue.js'
import { ProxySignIns } from '../proxy-sign-ins.js'
import type { ProxyAnswer, ProxyAsk, ProxyServer } from '../proxy-sign-ins.js'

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
  readonly asks: boolean[]
}

function world (waiting: string[] = []): World {
  const sheets: Sheet[] = []
  const log: string[] = []
  const w: Omit<World, 'signIns'> & { signIns?: ProxySignIns<string> } = { sheets, log, waiting, front: waiting[0] ?? '', given: 0, asks: [] }
  w.signIns = new ProxySignIns<string>({
    waitingTab: (besides) => w.waiting.filter((tab) => tab !== besides).sort((a, b) => Number(b === w.front) - Number(a === w.front))[0],
    inFront: (tab) => tab === w.front,
    raise: (tab, server, first, username, done) => {
      const sheet: Sheet = { tab, server, first, username, end: done, gone: false }
      sheets.push(sheet)
      return () => { sheet.gone = true }
    },
    changed: () => { w.asks.push(w.signIns?.asks() ?? false) },
    given: () => { w.given += 1 },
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
    expect(w.signIns.pageOpened()).toBe(true)
    expect(w.sheets.map(({ tab, gone }) => [tab, gone])).toEqual([['first', true], ['second', false]])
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
    w.signIns.tabLeft((tab) => tab === 'two')
    expect(await answer).toEqual(NONE)
    expect(w.sheets[1]?.gone).toBe(true)
    // Nobody turned it away: the next page that waits is asked over.
    w.waiting = ['three']
    void w.signIns.ask(own())
    expect(w.sheets.at(-1)?.tab).toBe('three')
  })

  it('is given up on when no tab can show it', async () => {
    const w = world(['one', 'two'])
    const signIns = new ProxySignIns<string>({ waitingTab: (besides) => besides === 'one' ? 'two' : 'one', inFront: () => true, raise: (_tab, _server, _first, _username, done) => { done(undefined); return () => {} }, changed: () => {}, given: () => {}, log: () => {} })
    expect(await signIns.ask(own())).toEqual(NONE)
    expect(w.sheets).toEqual([])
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
    expect(w.signIns.pageOpened()).toBe(true)
    void w.signIns.ask(own())
    expect(w.sheets).toHaveLength(2)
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
    w.signIns.pageOpened()
    const second = w.signIns.ask(own())
    w.sheets[1]?.end(RIGHT)
    await second
    expect(w.log).toEqual(["the system's proxy asks for a sign-in", "the sign-in to the system's proxy was turned away", "a sign-in to the system's proxy was given"])
    for (const spy of spies) { expect(spy).not.toHaveBeenCalled(); spy.mockRestore() }
  })
})
