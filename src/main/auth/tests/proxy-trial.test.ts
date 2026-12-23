// The one request that learns whether a proxy takes a new answer: what it asks for, to which challenge it signs in, and what it makes
// of each way such a request ends. The network is a fake `net`, driven by hand.

import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import type { Net } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Mock } from 'vitest'
import type { ProxyServer } from '../proxy-sign-ins.js'
import { tryAtProxy, WORD_MS } from '../proxy-trial.js'

const CORP: ProxyServer = { transport: 'http', host: 'proxy.corp', port: 3128, kind: 'basic', realm: 'corp' }
const CHALLENGE = { isProxy: true, host: 'proxy.corp', port: 3128, scheme: 'basic', realm: 'corp' }
const ANSWER = { username: 'ann', password: 'typed' }
const URL_OF_IT = 'https://server.test/key-in-the-path?and=query'

type Login = readonly [username?: string, password?: string]
interface Made { readonly options: Record<string, unknown>, readonly request: EventEmitter & { aborted: boolean }, readonly asks: (info?: Partial<typeof CHALLENGE>) => Login | undefined, readonly answers: (statusCode: number) => void, readonly fails: (message: string) => void }

function network (): { net: Pick<Net, 'request'>, made: Made[] } {
  const made: Made[] = []
  const request = (options: Record<string, unknown>): unknown => {
    const one = Object.assign(new EventEmitter(), { aborted: false, setHeader: () => {}, write: () => {}, end: () => {}, abort: () => { one.aborted = true } })
    made.push({
      options,
      request: one,
      asks: (info = {}) => { let given: Login | undefined; one.emit('login', { ...CHALLENGE, ...info }, (...login: Login) => { given = login }); return given },
      answers: (statusCode) => { one.emit('response', Object.assign(new PassThrough().end(), { statusCode, headers: {} })) },
      fails: (message) => { one.emit('error', new Error(message)) }
    })
    return one
  }
  return { net: { request } as unknown as Pick<Net, 'request'>, made }
}

/** A session whose settings send every address the way `way` says. */
const session = (way = 'PROXY proxy.corp:3128'): { resolveProxy: Mock<(url: string) => Promise<string>>, clearAuthCache: Mock<() => Promise<void>>, closeAllConnections: Mock<() => Promise<void>> } =>
  ({ resolveProxy: vi.fn(async (_url: string) => way), clearAuthCache: vi.fn(async () => {}), closeAllConnections: vi.fn(async () => {}) })

/** The trial, once its request is made. */
async function begun (server = CORP): Promise<{ one: Made, word: Promise<string | undefined>, through: ReturnType<typeof session> }> {
  const { net, made } = network()
  const through = session(server.transport === 'https' ? 'HTTPS proxy.corp:3128' : undefined)
  const word = tryAtProxy(net, through, server, ANSWER, URL_OF_IT, moved.signal)
  await vi.waitFor(() => { expect(made).toHaveLength(1) })
  return { one: made[0] as Made, word, through }
}

let moved = new AbortController()
beforeEach(() => { moved = new AbortController() })
afterEach(() => { vi.useRealTimers() })

describe('the word of the proxy', () => {
  it('is that it took the answer when the server behind it answers, whatever it says', async () => {
    const { one, word, through } = await begun()
    expect(one.asks()).toEqual(['ann', 'typed'])
    one.answers(404)
    expect(await word).toBe('taken')
    expect(one.options).toMatchObject({ url: 'https://server.test/', method: 'HEAD', credentials: 'omit', redirect: 'manual', session: through })
  })

  it.each(['net::ERR_TUNNEL_CONNECTION_FAILED', 'net::ERR_CERT_AUTHORITY_INVALID', 'net::ERR_SSL_PROTOCOL_ERROR'])('is that too when it is past the sign-in and the request fails behind it (%s)', async (message) => {
    const { one, word } = await begun()
    one.asks()
    one.fails(message)
    expect(await word).toBe('taken')
  })

  it('is that it refused it when it asks the same request again, which then ends: the answer is sent once', async () => {
    const { one, word } = await begun()
    one.asks()
    expect(one.asks()).toEqual([])
    expect(await word).toBe('refused')
    expect(one.request.aborted).toBe(true)
  })

  it('is none when it says nothing in the time it has', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const limit = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => { const over = new AbortController(); setTimeout(() => { over.abort(new Error('timed out')) }, ms); return over.signal })
    const { net, made } = network()
    const word = tryAtProxy(net, session(), CORP, ANSWER, URL_OF_IT, moved.signal)
    await vi.advanceTimersByTimeAsync(0)
    made[0]?.asks()
    await vi.advanceTimersByTimeAsync(WORD_MS)
    expect(await word).toBeUndefined()
    limit.mockRestore()
  })

  it.each(['net::ERR_PROXY_CONNECTION_FAILED', 'net::ERR_CONNECTION_RESET', 'net::ERR_TIMED_OUT'])('is none when the connection to it fails (%s)', async (message) => {
    const { one, word } = await begun()
    one.asks()
    one.fails(message)
    expect(await word).toBeUndefined()
  })

  it('is none when it never asked: an answer that came without a sign-in says nothing of one', async () => {
    const { one, word } = await begun()
    one.answers(200)
    expect(await word).toBeUndefined()
  })
})

describe('where the answer goes in a trial', () => {
  it.each([
    ['another host', { host: 'proxy.evil' }],
    ['another port', { port: 3129 }],
    ['another kind of sign-in', { scheme: 'digest' }],
    ['another realm', { realm: 'guests' }],
    ['a server', { isProxy: false }]
  ] as const)('not to %s that asks', async (_what, info) => {
    const { one, word } = await begun()
    expect(one.asks(info)).toEqual([])
    expect(await word).toBeUndefined()
  })

  it.each([
    ['goes round every proxy', 'DIRECT', CORP],
    ['goes to another', 'PROXY other.corp:3128', CORP],
    ['reaches it in the clear, where it was typed for one over TLS', 'PROXY proxy.corp:3128', { ...CORP, transport: 'https' as const }],
    ['is not known', 'PROXY proxy.corp:3128', { ...CORP, transport: 'unknown' as const }]
  ])('nowhere, and no request is made, when the way %s', async (_what, way, server) => {
    const { net, made } = network()
    expect(await tryAtProxy(net, session(way), server, ANSWER, URL_OF_IT, moved.signal)).toBeUndefined()
    expect(made).toEqual([])
  })

  it('nowhere any more once the system\'s proxy moved', async () => {
    const { one, word } = await begun()
    moved.abort()
    expect(await word).toBeUndefined()
    expect(one.request.aborted).toBe(true)
  })

  it('to that proxy as the settings are after the clearing, which takes a while', async () => {
    const { net, made } = network()
    const through = session('HTTPS proxy.corp:3128')
    through.closeAllConnections.mockImplementation(async () => { through.resolveProxy.mockResolvedValue('PROXY proxy.corp:3128') })
    expect(await tryAtProxy(net, through, { ...CORP, transport: 'https' }, ANSWER, URL_OF_IT, moved.signal)).toBeUndefined()
    expect(made).toEqual([])
  })

  it('after what an earlier trial left in the session is gone', async () => {
    const { through, one, word } = await begun({ ...CORP, transport: 'https' })
    expect(through.clearAuthCache).toHaveBeenCalledOnce()
    expect(through.closeAllConnections).toHaveBeenCalledOnce()
    expect(through.resolveProxy, 'the path is shown to no script').toHaveBeenCalledWith('https://server.test/')
    one.fails('net::ERR_FAILED')
    await word
  })
})
