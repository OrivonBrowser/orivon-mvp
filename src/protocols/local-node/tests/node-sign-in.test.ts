// A node behind a proxy that asks for a sign-in: what it asks main, what it does with the answer, and where the answer never goes.
// Real proxies on loopback, one Basic and one Digest, that judge the header by themselves.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { connectThroughProxy } from '../../../broker/route/proxy-upstream.js'
import type { ProxyEntry, ProxySignInHeader } from '../../../broker/route/proxy-upstream.js'
import { basicProxy, closeAll, digestProxy, listening, startConnectProxy, startEcho } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy, ConnectProxyOptions } from '../../../broker/route/tests/proxy-upstream-fixtures.test-helpers.js'
import { createServer } from 'node:net'
import { createNodeNet } from '../node-net.js'
import { createNodeSignIn, createParentSignIn } from '../node-sign-in.js'
import type { NodeSignIn } from '../node-sign-in.js'
import { createProxiedNetDeps, REFUSALS_BEFORE_REST } from '../node-proxy.js'
import type { FromNode, SignInAnswer, SignInAsk, SystemWay, ToNode } from '../protocol.js'

afterEach(closeAll)

const PEER = '8.8.8.8'
const http = (port: number): ProxyEntry => ({ scheme: 'http', host: '127.0.0.1', port })
const login = (password: string, revision: number): SignInAnswer => ({ username: 'ann', password, revision })

interface Node {
  readonly connect: (port?: number, host?: string) => Promise<void>
  readonly asks: SignInAsk[]
  readonly unanswered: boolean[]
  readonly reset: () => void
  readonly renew: () => void
  readonly lines: string[]
}

/** A node sent through `proxies`, whose main answers each ask for a sign-in with the next of `answers`. */
function node (proxies: () => readonly ProxyEntry[], answers: Array<SignInAnswer | Promise<SignInAnswer>>, way?: (host: string) => SystemWay): Node {
  const asks: SignInAsk[] = []
  const unanswered: boolean[] = []
  const lines: string[] = []
  let renew: () => void = () => {}
  const { deps, reset } = createProxiedNetDeps(async (host) => way?.(host) ?? { kind: 'proxies', proxies: proxies() }, ['https://doh.test/dns-query'], {
    prefixNow: async () => undefined,
    signIn: { ask: async (ask) => { asks.push(ask); return await (answers.shift() ?? { none: 'unanswered' as const }) }, onRenew: (listener) => { renew = listener } },
    onSignIn: (unsupported) => { unanswered.push(unsupported) },
    log: (line) => { lines.push(line) }
  })
  const net = createNodeNet(24_243, deps)
  return { connect: async (port = 443, host = PEER) => { await net.connect({ host, port }) }, asks, unanswered, reset, renew: () => { renew() }, lines }
}

const refused = async (attempt: Promise<unknown>): Promise<string | undefined> => await attempt.then(() => undefined, (error: unknown) => (error as { platformCode?: string }).platformCode ?? 'failed')
async function proxy (options: ConnectProxyOptions, ports: readonly number[] = [443, 4001, 4002]): Promise<ConnectProxy> {
  const echo = await startEcho()
  return await startConnectProxy({ targets: Object.fromEntries(ports.map((port) => [`${PEER}:${String(port)}`, echo.port])), ...options })
}
const sent = (one: ConnectProxy): Array<string | undefined> => one.seen.map(({ headers }) => headers['proxy-authorization'])

describe('a node whose proxy asks for a sign-in', () => {
  it('asks main once, names the proxy, kind and realm, and signs every later connection in ahead', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    await n.connect(4001)
    expect(n.asks).toEqual([{ proxy: http(corp.port), kind: 'basic', realm: 'corp' }])
    expect(corp.seen).toHaveLength(3)
    expect(n.unanswered).toEqual([])
  })

  it('asks once for all the connections that meet the question together', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    let answer: (given: SignInAnswer) => void = () => {}
    const n = node(() => [http(corp.port)], [new Promise((resolve) => { answer = resolve })])
    const opening = Promise.all([n.connect(443), n.connect(4001), n.connect(4002)])
    await vi.waitFor(() => { expect(corp.seen).toHaveLength(3) })
    answer(login('right', 1))
    await opening
    expect(n.asks).toHaveLength(1)
  })

  it('says which answer was refused when it asks again, and never sends that one a second time', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = node(() => [http(corp.port)], [login('wrong', 1), login('right', 2)])
    await n.connect()
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
    expect(sent(corp)).toHaveLength(3)
    expect(new Set(sent(corp)).size).toBe(3)
  })

  it('has one connection try a new answer while the others wait, so a wrong password is refused once and not sixty-four times', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') }, Array.from({ length: 40 }, (_, at) => 4001 + at))
    let answer: (given: SignInAnswer) => void = () => {}
    const n = node(() => [http(corp.port)], [login('wrong', 1), new Promise((resolve) => { answer = resolve })])
    const opening = Array.from({ length: 20 }, async (_, at) => { await n.connect(4001 + at) })
    await vi.waitFor(() => { expect(n.asks).toHaveLength(2) })
    // More arrive while the person is asked again: none carries the refused password.
    const later = Array.from({ length: 20 }, async (_, at) => { await n.connect(4021 + at) })
    await vi.waitFor(() => { expect(corp.seen.length).toBeGreaterThanOrEqual(41) })
    const wrong = `Basic ${Buffer.from('ann:wrong').toString('base64')}`
    expect(sent(corp).filter((header) => header === wrong)).toHaveLength(1)
    answer(login('right', 2))
    await Promise.all([...opening, ...later])
    expect(sent(corp).filter((header) => header === wrong)).toHaveLength(1)
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
  })

  it('asks for its answer again once main says the person\'s changed', async () => {
    let password = 'old'
    const corp = await proxy({ wants: (authorization, authority) => basicProxy('ann', password)(authorization, authority) })
    const n = node(() => [http(corp.port)], [login('old', 1), login('new', 2)])
    await n.connect()
    password = 'new'
    n.renew()
    await n.connect(4001)
    expect(n.asks).toHaveLength(2)
    expect(n.asks[1]?.tried).toBeUndefined()
    expect(sent(corp).filter((header) => header === `Basic ${Buffer.from('ann:old').toString('base64')}`)).toHaveLength(1)
  })

  it('says it cannot for a realm longer than main takes', async () => {
    const corp = await proxy({ wants: () => [`Basic realm="${'r'.repeat(1_025)}"`] })
    const n = node(() => [http(corp.port)], [])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect([n.asks, n.unanswered]).toEqual([[], [true]])
  })

  it('stops, and says why, when nobody answers', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = node(() => [http(corp.port)], [{ none: 'unanswered' }])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect(n.unanswered).toEqual([false])
  })

  it.each(['MD5', 'MD5-sess', 'SHA-256'])('signs in with a Digest (%s) and never sends the password', async (algorithm) => {
    const corp = await proxy({ wants: digestProxy('ann', 'right', { algorithm }) })
    const n = node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    await n.connect(4001)
    expect(n.asks).toHaveLength(1)
    expect(corp.seen).toHaveLength(3)
    expect(sent(corp).join()).not.toContain('right')
  })

  it('takes a nonce that grew old for that, not for a wrong password', async () => {
    const corp = await proxy({ wants: digestProxy('ann', 'right', { uses: 1 }) })
    const n = node(() => [http(corp.port)], [login('right', 1)])
    for (const port of [443, 4001, 4002]) await n.connect(port)
    expect(n.asks).toHaveLength(1)
  })

  it('asks again when a Digest answer is wrong', async () => {
    const corp = await proxy({ wants: digestProxy('ann', 'right') })
    const n = node(() => [http(corp.port)], [login('wrong', 1), login('right', 2)])
    await n.connect()
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
  })
})

describe('a kind of sign-in the node cannot give', () => {
  it('is said as one, with no Basic sent in its place', async () => {
    const corp = await proxy({ wants: () => ['Negotiate', 'NTLM'] })
    const n = node(() => [http(corp.port)], [])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect([n.asks, n.unanswered]).toEqual([[], [true]])
  })

  it('is Basic beside Negotiate too, unless the browser itself was signed in with Basic there', async () => {
    const wants = (authorization: string | undefined): string[] | undefined => basicProxy('ann', 'right')(authorization, '') === undefined ? undefined : ['Negotiate', 'Basic realm="corp"']
    const corp = await proxy({ wants })
    const none = node(() => [http(corp.port)], [{ none: 'unanswered' }])
    await refused(none.connect())
    expect(none.asks).toEqual([{ proxy: http(corp.port), kind: 'basic', realm: 'corp', stronger: true }])
    expect(none.unanswered).toEqual([true])
    const signedIn = node(() => [http(corp.port)], [login('right', 1)])
    await signedIn.connect()
  })
})

describe('a proxy that answers 407 for one connection only', () => {
  it('is refusing that connection once a sign-in was taken: nobody is asked, and the port is left alone after a while', async () => {
    const good = basicProxy('ann', 'right')
    const corp = await proxy({ wants: (authorization, authority) => authority.endsWith(':443') ? good(authorization, authority) : ['Basic realm="corp"'] })
    const n = node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) expect(await refused(n.connect(4001))).toBe('ECONNREFUSED')
    expect(n.asks).toHaveLength(1)
    expect(n.unanswered).toEqual([])
    expect(corp.seen).toHaveLength(2 + REFUSALS_BEFORE_REST)
    await n.connect()
  })

  it('is refusing it too when main says the answer stands', async () => {
    const corp = await proxy({ wants: () => ['Basic realm="corp"'] })
    const n = node(() => [http(corp.port)], [login('right', 1), { none: 'stands' }])
    expect(await refused(n.connect(4001))).toBe('ECONNREFUSED')
    expect(n.unanswered).toEqual([])
  })
})

describe('where a sign-in never goes', () => {
  it('to another proxy, port or realm: each is asked about by its own name', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const other = await proxy({ wants: basicProxy('ann', 'right', 'elsewhere') })
    let current = corp
    const n = node(() => [http(current.port)], [login('right', 1), { none: 'unanswered' }])
    await n.connect()
    current = other
    await refused(n.connect())
    expect(sent(other)).toEqual([undefined])
    expect(n.asks[1]).toEqual({ proxy: http(other.port), kind: 'basic', realm: 'elsewhere' })
  })

  it('to the same proxy under another realm, or asked by a weaker kind', async () => {
    let wants = digestProxy('ann', 'right')
    const corp = await proxy({ wants: (authorization, authority) => wants(authorization, authority) })
    const n = node(() => [http(corp.port)], [login('right', 1), { none: 'unanswered' }])
    await n.connect()
    wants = () => ['Basic realm="corp"']
    await refused(n.connect())
    expect(sent(corp).filter((header) => header?.startsWith('Basic'))).toEqual([])
    expect(n.asks[1]).toMatchObject({ kind: 'basic' })
    expect(n.asks[1]?.tried).toBeUndefined()
  })

  it('into the tunnel, to an address the system sends direct, or into the log', async () => {
    const got: Buffer[] = []
    const direct = await listening(createServer((socket) => { socket.on('data', (chunk) => { got.push(chunk) }); socket.write('HTTP/1.1 407 Proxy Authentication Required\r\nProxy-Authenticate: Basic realm="corp"\r\n\r\n') }))
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = node(() => [http(corp.port)], [login('right', 1)], (host) => host === PEER ? { kind: 'proxies', proxies: [http(corp.port)] } : { kind: 'direct' })
    await n.connect()
    // Nothing on this computer may be dialled by a node, so the system's DIRECT is judged by the refusal of the address, not by a socket.
    expect(await refused(n.connect(direct, '127.0.0.1'))).toBe('failed')
    expect(corp.tunnelled).toEqual([])
    expect(got).toEqual([])
    expect(n.lines.join('\n')).not.toMatch(/ann|right|corp/)
  })

  it('anywhere after the proxy moved: it is forgotten, and an answer that comes late is dropped', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    let answer: (given: SignInAnswer) => void = () => {}
    const n = node(() => [http(corp.port)], [new Promise((resolve) => { answer = resolve }), login('right', 2)])
    const opening = refused(n.connect())
    await vi.waitFor(() => { expect(n.asks).toHaveLength(1) })
    n.reset()
    answer(login('right', 1))
    expect(await opening).toBeDefined()
    expect(sent(corp)).toEqual([undefined])
    await n.connect()
    n.reset()
    expect(await refused(n.connect())).toBeDefined()
    expect(sent(corp).slice(-1)).toEqual([undefined])
  })
})

describe('the asks of main', () => {
  it('are answered by their number, however late', async () => {
    const posted: FromNode[] = []
    let say: (message: ToNode) => void = () => {}
    const { ask, onRenew } = createParentSignIn({ post: (message) => { posted.push(message) }, listen: (listener) => { say = listener } })
    const renewed = vi.fn()
    onRenew(renewed)
    say({ type: 'sign-in-renew' })
    expect(renewed).toHaveBeenCalledOnce()
    const question = { proxy: { scheme: 'http', host: 'proxy.test', port: 3128 }, kind: 'basic', realm: 'corp' } as const
    const [first, second] = [ask(question), ask({ ...question, realm: 'other' })]
    say({ type: 'sign-in', id: 9, answer: { none: 'unanswered' } })
    say({ type: 'sign-in', id: 2, answer: { none: 'unanswered' } })
    say({ type: 'sign-in', id: 1, answer: login('right', 4) })
    expect(await second).toEqual({ none: 'unanswered' })
    expect(await first).toEqual(login('right', 4))
    expect(posted).toEqual([{ type: 'sign-in-ask', id: 1, ask: question }, { type: 'sign-in-ask', id: 2, ask: { ...question, realm: 'other' } }])
  })
})

describe('a proxy that takes its time to refuse a wrong password, as one behind PAM or LDAP does', () => {
  it('is sent it by one connection, and not by all that wait, though it has said nothing for seconds', async () => {
    const good = basicProxy('ann', 'right')
    const wrong = `Basic ${Buffer.from('ann:wrong').toString('base64')}`
    // The fixture's `silence` stands in for the wait before the refusal.
    const corp = await proxy({ wants: (authorization, authority) => authorization === wrong ? 'silence' : good(authorization, authority) }, Array.from({ length: 20 }, (_, at) => 4001 + at))
    const n = node(() => [http(corp.port)], [login('wrong', 1)])
    const opening = Array.from({ length: 20 }, async (_, at) => await refused(n.connect(4001 + at)))
    await new Promise((resolve) => { setTimeout(resolve, 3_000) })
    const times = sent(corp).filter((header) => header === wrong).length
    n.reset()
    await Promise.all(opening)
    expect(times).toBe(1)
  }, 15_000)
})

describe('an answer the proxy has not judged yet', () => {
  const PROXY = http(3128)
  const BASIC = ['Basic realm="corp"']
  const later = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 5) }) }

  /** The sign-in of a node whose main gives `answers`, and connections that have met the proxy's question. */
  function signingIn (...answers: SignInAnswer[]): { signIn: NodeSignIn, asks: SignInAsk[], opens: (port: number, sent?: ProxySignInHeader) => { got: ProxySignInHeader | 'refused' | undefined } } {
    const asks: SignInAsk[] = []
    const signIn = createNodeSignIn(async (ask) => { asks.push(ask); return answers.shift() ?? { none: 'unanswered' } }, () => {})
    const opens = (port: number, sent?: ProxySignInHeader): { got: ProxySignInHeader | 'refused' | undefined } => {
      const one: { got: ProxySignInHeader | 'refused' | undefined } = { got: undefined }
      void signIn.asked(PROXY, `${PEER}:${String(port)}`, BASIC, sent, new AbortController().signal).then((got) => { one.got = got })
      return one
    }
    return { signIn, asks, opens }
  }
  const headers = (all: ReadonlyArray<{ got: unknown }>): number => all.filter(({ got }) => got !== undefined).length

  it('is tried by the next connection when the one before it is over without a word, one after another, and by all once it is taken', async () => {
    const { signIn, opens } = signingIn(login('right', 1))
    const all = [4001, 4002, 4003, 4004].map((port) => opens(port))
    await later()
    expect(all.map(({ got }) => got !== undefined)).toEqual([true, false, false, false])
    signIn.over(all[0]?.got as ProxySignInHeader)
    await later()
    expect(all.map(({ got }) => got !== undefined)).toEqual([true, true, false, false])
    expect(signIn.ahead(PROXY, `${PEER}:4005`), 'nobody sends it ahead yet').toBeUndefined()
    signIn.taken(PROXY, all[1]?.got as ProxySignInHeader)
    await later()
    expect(headers(all)).toBe(4)
    expect(signIn.ahead(PROXY, `${PEER}:4005`)).toBeDefined()
  })

  it('is tried first by a connection to the web\'s port, whose server answers, where a peer may be gone', async () => {
    const { opens } = signingIn(login('right', 1))
    const all = [4001, 4002, 443].map((port) => opens(port))
    await later()
    expect(all.map(({ got }) => got !== undefined)).toEqual([false, false, true])
  })

  it('needs no trial when main says the proxy took it', async () => {
    const { opens } = signingIn({ ...login('right', 1), taken: true } as SignInAnswer)
    const all = [4001, 4002, 4003].map((port) => opens(port))
    await later()
    expect(headers(all)).toBe(3)
  })

  it('is not asked for again, and so tried twice at once, when main\'s answers change during the trial', async () => {
    const { signIn, asks, opens } = signingIn(login('wrong', 1), login('right', 2))
    const first = opens(4001)
    await later()
    signIn.renew()
    const second = opens(4002)
    await later()
    expect([asks.length, second.got]).toEqual([1, undefined])
    // The one that tried it ends without a word: the answer is old by now.
    signIn.over(first.got as ProxySignInHeader)
    await later()
    expect(asks).toHaveLength(2)
    expect(second.got).toMatchObject({ value: `Basic ${Buffer.from('ann:right').toString('base64')}` })
  })

  it('lets the next one try when the connection that was to carry it never reached the proxy', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const own = createNodeSignIn(async () => login('right', 1), () => {})
    const signal = new AbortController()
    // Given up on between the answer and the connection that carries it.
    const failing: NodeSignIn = { ...own, asked: async (...args) => { const next = await own.asked(...args); signal.abort(); return next } }
    await expect(connectThroughProxy(http(corp.port), PEER, 4001, signal.signal, { signIn: failing })).rejects.toThrow()
    const socket = await connectThroughProxy(http(corp.port), PEER, 4002, new AbortController().signal, { signIn: own })
    socket.destroy()
  })
})
