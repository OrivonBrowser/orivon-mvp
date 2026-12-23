// An integration behind a proxy that asks for a sign-in: what the browser is asked, what the broker does with the answer, and where the answer never goes.
// Real proxies on loopback, Basic and Digest, that judge the header by themselves.

import { createServer } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { dialTcp } from '../../adapters/node-adapters.js'
import type { Dial } from '../../broker-contracts.js'
import { connectThroughProxy } from '../../route/proxy-upstream.js'
import type { ProxyEntry, ProxySignIn, ProxySignInHeader } from '../../route/proxy-upstream.js'
import { basicProxy, closeAll, digestProxy, listening, startConnectProxy, startEcho } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import type { ConnectProxy, ConnectProxyOptions } from '../../route/tests/proxy-upstream-fixtures.test-helpers.js'
import { okSocket } from '../../tests/index.test-helpers.js'
import { REFUSALS_BEFORE_REST } from '../proxy-route.js'
import { MAX_REALMS, createSharedSignIn } from '../proxy-sign-in.js'
import type { SharedSignIn } from '../proxy-sign-in.js'
import type { SignInAnswer, SignInAsk, SystemWay, WayWord } from '../way.js'
import { NODE, OTHER, PEER, http, world } from './integration-ways.test-helpers.js'

afterEach(closeAll)

const login = (password: string, revision: number): SignInAnswer => ({ username: 'ann', password, revision })

interface Node {
  readonly connect: (port?: number, host?: string, integration?: string) => Promise<void>
  readonly asks: SignInAsk[]
  /** Whether each connection that met a sign-in nobody gave was told so, and whether of a kind that cannot be given. */
  readonly unanswered: () => boolean[]
  readonly told: Array<[string, WayWord | undefined]>
  readonly moved: () => void
  readonly renew: () => void
  /** The person signs in: the browser has `answer` for the next ask, and says that its answers changed. */
  readonly signedIn: (answer: SignInAnswer) => void
  readonly lines: string[]
}

/** An integration sent through `proxies`, whose browser answers each ask for a sign-in with the next of `answers`. */
async function node (proxies: () => readonly ProxyEntry[], answers: Array<SignInAnswer | Promise<SignInAnswer>>, way?: (host: string) => SystemWay, dial: Dial = async () => okSocket()): Promise<Node> {
  const w = await world((host) => way?.(host) ?? { kind: 'proxies', proxies: proxies() }, { answers, deps: { dial } })
  return {
    connect: async (port = 443, host = PEER, integration = NODE) => { await w.broker.net.connect(integration, { host, port }) },
    asks: w.signInAsks,
    unanswered: () => w.told.flatMap(([, word]) => word === 'sign-in' ? [false] : word === 'sign-in-kind' ? [true] : []),
    told: w.told,
    moved: w.moved,
    renew: w.renew,
    signedIn: (answer) => { answers.push(answer); w.renew() },
    lines: w.lines
  }
}

const refused = async (attempt: Promise<unknown>): Promise<string | undefined> => await attempt.then(() => undefined, (error: unknown) => (error as { platformCode?: string }).platformCode ?? 'failed')
async function proxy (options: ConnectProxyOptions, ports: readonly number[] = [443, 4001, 4002]): Promise<ConnectProxy> {
  const echo = await startEcho()
  return await startConnectProxy({ targets: Object.fromEntries(ports.map((port) => [`${PEER}:${String(port)}`, echo.port])), ...options })
}
const sent = (one: ConnectProxy): Array<string | undefined> => one.seen.map(({ headers }) => headers['proxy-authorization'])

describe('an integration whose proxy asks for a sign-in', () => {
  it('asks the browser once, names the proxy, kind and realm, and signs every later connection in ahead', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = await node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    await n.connect(4001)
    expect(n.asks).toEqual([{ proxy: http(corp.port), kind: 'basic', realm: 'corp' }])
    expect(corp.seen).toHaveLength(3)
    expect(n.unanswered()).toEqual([])
  })

  it('asks once for all the connections that meet the question together', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    let answer: (given: SignInAnswer) => void = () => {}
    const n = await node(() => [http(corp.port)], [new Promise((resolve) => { answer = resolve })])
    const opening = Promise.all([n.connect(443), n.connect(4001), n.connect(4002)])
    await vi.waitFor(() => { expect(corp.seen).toHaveLength(3) })
    answer(login('right', 1))
    await opening
    expect(n.asks).toHaveLength(1)
  })

  it('says which answer was refused when it asks again, and never sends that one a second time', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = await node(() => [http(corp.port)], [login('wrong', 1), login('right', 2)])
    await n.connect()
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
    expect(sent(corp)).toHaveLength(3)
    expect(new Set(sent(corp)).size).toBe(3)
  })

  it('has one connection try a new answer while the others wait, so a wrong password is refused once and not sixty-four times', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') }, Array.from({ length: 40 }, (_, at) => 4001 + at))
    let answer: (given: SignInAnswer) => void = () => {}
    const n = await node(() => [http(corp.port)], [login('wrong', 1), new Promise((resolve) => { answer = resolve })])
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

  it('asks for its answer again once the browser says the person\'s changed', async () => {
    let password = 'old'
    const corp = await proxy({ wants: (authorization, authority) => basicProxy('ann', password)(authorization, authority) })
    const n = await node(() => [http(corp.port)], [login('old', 1), login('new', 2)])
    await n.connect()
    password = 'new'
    n.renew()
    await n.connect(4001)
    expect(n.asks).toHaveLength(2)
    expect(n.asks[1]?.tried).toBeUndefined()
    expect(sent(corp).filter((header) => header === `Basic ${Buffer.from('ann:old').toString('base64')}`)).toHaveLength(1)
  })

  it('says it cannot for a realm longer than the browser is asked about', async () => {
    const corp = await proxy({ wants: () => [`Basic realm="${'r'.repeat(1_025)}"`] })
    const n = await node(() => [http(corp.port)], [])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect([n.asks, n.unanswered()]).toEqual([[], [true]])
  })

  it('is refused, and says why, when nobody answers', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = await node(() => [http(corp.port)], [{ none: 'unanswered' }])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect(n.unanswered()).toEqual([false])
  })

  it.each(['MD5', 'MD5-sess', 'SHA-256'])('signs in with a Digest (%s) and never sends the password', async (algorithm) => {
    const corp = await proxy({ wants: digestProxy('ann', 'right', { algorithm }) })
    const n = await node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    await n.connect(4001)
    expect(n.asks).toHaveLength(1)
    expect(corp.seen).toHaveLength(3)
    expect(sent(corp).join()).not.toContain('right')
  })

  it('takes a nonce that grew old for that, not for a wrong password', async () => {
    const corp = await proxy({ wants: digestProxy('ann', 'right', { uses: 1 }) })
    const n = await node(() => [http(corp.port)], [login('right', 1)])
    for (const port of [443, 4001, 4002]) await n.connect(port)
    expect(n.asks).toHaveLength(1)
  })

  it('asks again when a Digest answer is wrong', async () => {
    const corp = await proxy({ wants: digestProxy('ann', 'right') })
    const n = await node(() => [http(corp.port)], [login('wrong', 1), login('right', 2)])
    await n.connect()
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
  })
})

describe('a kind of sign-in that cannot be given', () => {
  it('is said as one, with no Basic sent in its place', async () => {
    const corp = await proxy({ wants: () => ['Negotiate', 'NTLM'] })
    const n = await node(() => [http(corp.port)], [])
    expect(await refused(n.connect())).toBe('ECONNREFUSED')
    expect([n.asks, n.unanswered()]).toEqual([[], [true]])
  })

  it('is Basic beside Negotiate too, unless the browser itself was signed in with Basic there', async () => {
    const wants = (authorization: string | undefined): string[] | undefined => basicProxy('ann', 'right')(authorization, '') === undefined ? undefined : ['Negotiate', 'Basic realm="corp"']
    const corp = await proxy({ wants })
    const none = await node(() => [http(corp.port)], [{ none: 'unanswered' }])
    await refused(none.connect())
    expect(none.asks).toEqual([{ proxy: http(corp.port), kind: 'basic', realm: 'corp', stronger: true }])
    expect(none.unanswered()).toEqual([true])
    const signedIn = await node(() => [http(corp.port)], [login('right', 1)])
    await signedIn.connect()
  })
})

describe('a proxy that answers 407 for one connection only', () => {
  it('is refusing that connection once a sign-in was taken: nobody is asked, and the port is left alone after a while', async () => {
    const good = basicProxy('ann', 'right')
    const corp = await proxy({ wants: (authorization, authority) => authority.endsWith(':443') ? good(authorization, authority) : ['Basic realm="corp"'] })
    const n = await node(() => [http(corp.port)], [login('right', 1)])
    await n.connect()
    for (let times = 0; times < REFUSALS_BEFORE_REST + 2; times += 1) expect(await refused(n.connect(4001))).toBe('ECONNREFUSED')
    expect(n.asks).toHaveLength(1)
    expect(n.unanswered()).toEqual([])
    expect(corp.seen).toHaveLength(2 + REFUSALS_BEFORE_REST)
    await n.connect()
  })

  it('is refusing it too when the browser says the answer stands', async () => {
    const corp = await proxy({ wants: () => ['Basic realm="corp"'] })
    const n = await node(() => [http(corp.port)], [login('right', 1), { none: 'stands' }])
    expect(await refused(n.connect(4001))).toBe('ECONNREFUSED')
    expect(n.unanswered()).toEqual([])
  })
})

describe('where a sign-in never goes', () => {
  it('to another proxy, port or realm: each is asked about by its own name', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const other = await proxy({ wants: basicProxy('ann', 'right', 'elsewhere') })
    let current = corp
    const n = await node(() => [http(current.port)], [login('right', 1), { none: 'unanswered' }])
    await n.connect()
    current = other
    await refused(n.connect())
    expect(sent(other)).toEqual([undefined])
    expect(n.asks[1]).toEqual({ proxy: http(other.port), kind: 'basic', realm: 'elsewhere' })
  })

  it('to the same proxy under another realm, or asked by a weaker kind', async () => {
    let wants = digestProxy('ann', 'right')
    const corp = await proxy({ wants: (authorization, authority) => wants(authorization, authority) })
    const n = await node(() => [http(corp.port)], [login('right', 1), { none: 'unanswered' }])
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
    // A server that asks for a sign-in itself stands behind the one address the system sends outside the proxy.
    const n = await node(() => [http(corp.port)], [login('right', 1)], (host) => host === PEER ? { kind: 'proxies', proxies: [http(corp.port)] } : { kind: 'direct' }, async (_addresses, _port, signal) => await dialTcp(['127.0.0.1'], direct, signal))
    await n.connect()
    await n.connect(443, '9.9.9.9')
    expect(corp.tunnelled).toEqual([])
    expect(got).toEqual([])
    expect(n.asks).toHaveLength(1)
    expect(n.lines.join('\n')).not.toMatch(/ann|right|corp/)
  })

  it('anywhere after the proxy moved: it is forgotten, and an answer that comes late is dropped', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    let answer: (given: SignInAnswer) => void = () => {}
    const n = await node(() => [http(corp.port)], [new Promise((resolve) => { answer = resolve }), login('right', 2)])
    const opening = refused(n.connect())
    await vi.waitFor(() => { expect(n.asks).toHaveLength(1) })
    n.moved()
    answer(login('right', 1))
    expect(await opening).toBeDefined()
    expect(sent(corp)).toEqual([undefined])
    await n.connect()
    n.moved()
    expect(await refused(n.connect())).toBeDefined()
    expect(sent(corp).slice(-1)).toEqual([undefined])
  })
})

describe('one record for every integration', () => {
  it('has a new answer tried once and not once for each, and every one signed in with it', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    let answer: (given: SignInAnswer) => void = () => {}
    const n = await node(() => [http(corp.port)], [login('wrong', 1), new Promise((resolve) => { answer = resolve })])
    const opening = Promise.all([n.connect(443), n.connect(4001, PEER, OTHER), n.connect(4002, PEER, OTHER)])
    await vi.waitFor(() => { expect(n.asks).toHaveLength(2) })
    answer(login('right', 2))
    await opening
    const wrong = `Basic ${Buffer.from('ann:wrong').toString('base64')}`
    expect(sent(corp).filter((header) => header === wrong)).toHaveLength(1)
    expect(n.asks.map(({ tried }) => tried)).toEqual([undefined, 1])
  })

  it('says of each integration alone what its own connections met', async () => {
    const corp = await proxy({ wants: () => ['Negotiate'] })
    const n = await node(() => [http(corp.port)], [])
    await refused(n.connect())
    expect(n.told).toEqual([[NODE, 'through'], [NODE, 'sign-in-kind']])
  })
})

describe('an integration stopped for want of a sign-in', () => {
  it('goes on as soon as the person signed in: the ports that were refused are asked for again at once, and nothing more is said of the sign-in', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const n = await node(() => [http(corp.port)], Array.from({ length: REFUSALS_BEFORE_REST }, (): SignInAnswer => ({ none: 'unanswered' })))
    for (let times = 0; times < REFUSALS_BEFORE_REST + 1; times += 1) await refused(n.connect(4001))
    expect(corp.seen, 'the port rests').toHaveLength(REFUSALS_BEFORE_REST)
    expect(n.told.at(-1)).toEqual([NODE, 'sign-in'])
    n.signedIn(login('right', 1))
    await n.connect(4001)
    expect(n.told.slice(-2)).toEqual([[NODE, undefined], [NODE, 'through']])
  })
})

describe('a proxy that names realm after realm', () => {
  it('has the person asked about three at most until the system\'s proxy moves: it cannot put sheet after sheet before them', async () => {
    let realm = 0
    const corp = await proxy({ wants: () => { realm += 1; return [`Basic realm="made up ${String(realm)}"`] } })
    const n = await node(() => [http(corp.port)], [])
    for (let times = 0; times < MAX_REALMS + 3; times += 1) await refused(n.connect())
    expect(n.asks).toHaveLength(MAX_REALMS)
    n.moved()
    await refused(n.connect())
    expect(n.asks).toHaveLength(MAX_REALMS + 1)
  })
})

describe('what an integration is told of a sign-in', () => {
  it('is that the connection was refused, in the words of any refusal: no realm, name, password or proxy', async () => {
    const plain = await proxy({ status: 403 })
    const corp = await proxy({ wants: basicProxy('ann', 'right', 'the-realm') })
    const words = async (one: ConnectProxy, answers: SignInAnswer[]): Promise<unknown> => {
      const n = await node(() => [http(one.port)], answers)
      return await n.connect(443).then(() => undefined, (error: unknown) => ({ ...(error as object), message: (error as Error).message }))
    }
    const refusal = await words(plain, [])
    expect(refusal).toMatchObject({ code: 'unreachable', platformCode: 'ECONNREFUSED' })
    expect(await words(corp, [])).toEqual(refusal)
    expect(await words(corp, [login('wrong', 1)])).toEqual(refusal)
  })

  it('says what is told and logged of it in words that name nobody', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right', 'the-realm') })
    const n = await node(() => [http(corp.port)], [login('wrong', 1)])
    for (let times = 0; times < REFUSALS_BEFORE_REST + 1; times += 1) await refused(n.connect(4001))
    expect(JSON.stringify([n.told, n.lines])).not.toMatch(/ann|wrong|the-realm|127\.0\.0\.1|Basic/)
  })
})

describe('a proxy that takes its time to refuse a wrong password, as one behind PAM or LDAP does', () => {
  it('is sent it by one connection, and not by all that wait, though it has said nothing for seconds', async () => {
    const good = basicProxy('ann', 'right')
    const wrong = `Basic ${Buffer.from('ann:wrong').toString('base64')}`
    // The fixture's `silence` stands in for the wait before the refusal.
    const corp = await proxy({ wants: (authorization, authority) => authorization === wrong ? 'silence' : good(authorization, authority) }, Array.from({ length: 20 }, (_, at) => 4001 + at))
    const n = await node(() => [http(corp.port)], [login('wrong', 1)])
    const opening = Array.from({ length: 20 }, async (_, at) => await refused(n.connect(4001 + at)))
    await new Promise((resolve) => { setTimeout(resolve, 3_000) })
    const times = sent(corp).filter((header) => header === wrong).length
    n.moved()
    await Promise.all(opening)
    expect(times).toBe(1)
  }, 15_000)
})

describe('an answer the proxy has not judged yet', () => {
  const PROXY = http(3128)
  const BASIC = ['Basic realm="corp"']
  const later = async (): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, 5) }) }

  /** The one record where the browser gives `answers`, as one integration uses it, and connections that have met the proxy's question. */
  function signingIn (...answers: SignInAnswer[]): { shared: SharedSignIn, signIn: ProxySignIn, asks: SignInAsk[], opens: (port: number, sent?: ProxySignInHeader) => { got: ProxySignInHeader | 'refused' | undefined } } {
    const asks: SignInAsk[] = []
    const shared = createSharedSignIn(async (ask) => { asks.push(ask); return answers.shift() ?? { none: 'unanswered' } })
    const signIn = shared.telling(() => {})
    const opens = (port: number, sent?: ProxySignInHeader): { got: ProxySignInHeader | 'refused' | undefined } => {
      const one: { got: ProxySignInHeader | 'refused' | undefined } = { got: undefined }
      void signIn.asked(PROXY, `${PEER}:${String(port)}`, BASIC, sent, new AbortController().signal).then((got) => { one.got = got })
      return one
    }
    return { shared, signIn, asks, opens }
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

  it('needs no trial when the browser says the proxy took it', async () => {
    const { opens } = signingIn({ ...login('right', 1), taken: true } as SignInAnswer)
    const all = [4001, 4002, 4003].map((port) => opens(port))
    await later()
    expect(headers(all)).toBe(3)
  })

  it('is not asked for again, and so tried twice at once, when the browser\'s answers change during the trial', async () => {
    const { shared, signIn, asks, opens } = signingIn(login('wrong', 1), login('right', 2))
    const first = opens(4001)
    await later()
    shared.renew()
    const second = opens(4002)
    await later()
    expect([asks.length, second.got]).toEqual([1, undefined])
    // The one that tried it ends without a word: the answer is old by now.
    signIn.over(first.got as ProxySignInHeader)
    await later()
    expect(asks).toHaveLength(2)
    expect(second.got).toMatchObject({ value: `Basic ${Buffer.from('ann:right').toString('base64')}` })
  })

  it('is tried by one connection of all integrations, which share the record, and not by one of each', async () => {
    const shared = createSharedSignIn(async () => login('right', 1))
    const got: unknown[] = []
    for (const port of [4001, 4002, 4003]) void shared.telling(() => {}).asked(PROXY, `${PEER}:${String(port)}`, BASIC, undefined, new AbortController().signal).then((header) => { got.push(header) })
    await later()
    expect(got).toHaveLength(1)
  })

  it('lets the next one try when the connection that was to carry it never reached the proxy', async () => {
    const corp = await proxy({ wants: basicProxy('ann', 'right') })
    const own = createSharedSignIn(async () => login('right', 1)).telling(() => {})
    const signal = new AbortController()
    // Given up on between the answer and the connection that carries it.
    const failing: ProxySignIn = { ...own, asked: async (...args) => { const next = await own.asked(...args); signal.abort(); return next } }
    await expect(connectThroughProxy(http(corp.port), PEER, 4001, signal.signal, { signIn: failing })).rejects.toThrow()
    const socket = await connectThroughProxy(http(corp.port), PEER, 4002, new AbortController().signal, { signIn: own })
    socket.destroy()
  })
})
