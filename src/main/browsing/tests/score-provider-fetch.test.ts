// netFetchJson: an app's lookup leaves through its route's session by a request that answers the front's challenge, and
// everything else leaves the ordinary way.
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { forgetSystemSettings, systemSettingsAre } from '../../route/tests/mirror-status.test-helpers.js'

beforeEach(() => { systemSettingsAre() })
afterEach(() => { forgetSystemSettings() })

vi.mock('electron', () => ({ net: { fetch: vi.fn(), request: vi.fn() }, session: { defaultSession: { resolveProxy: vi.fn() } } }))

const { net, session } = await import('electron')
const { OWN_READ_HEADER } = await import('../../../loader/fetch/content-root.js')
const { netFetchJson } = await import('../score-provider-client.js')
const { setLookupSessionSource, setDirectLookupSource } = await import('../../route/lookup-session.js')
const { setOwnRequests } = await import('../../route/own-requests.js')

const ROUTE = { name: 'route' } as unknown as Session
const APP = 'https://app.example'

function respondWith (statusCode: number, body: string): void {
  vi.mocked(net.request).mockImplementationOnce((() => {
    const request = new EventEmitter() as EventEmitter & { end: () => void, abort: () => void }
    request.abort = () => {}
    Object.assign(request, { setHeader: () => {} })
    request.end = () => {
      queueMicrotask(() => {
        const answer = Readable.from([Buffer.from(body)]) as Readable & { statusCode: number, headers: Record<string, string> }
        answer.statusCode = statusCode
        answer.headers = { 'content-type': 'application/json' }
        request.emit('response', answer)
      })
    }
    return request
  }) as never)
}

beforeEach(() => {
  vi.mocked(net.fetch).mockReset()
  vi.mocked(net.request).mockReset()
  setLookupSessionSource(async (origin) => origin === APP ? ROUTE : undefined)
  setOwnRequests(undefined)
  setDirectLookupSource(() => undefined)
})

describe('netFetchJson', () => {
  it('asks a routed app\'s provider in the route\'s session, by a request that can answer the front, never by the default fetch', async () => {
    respondWith(200, '{"standard":"x"}')

    const answer = await netFetchJson('http://provider.example/score/provider.json', APP)

    expect(answer).toEqual({ kind: 'ok', body: { standard: 'x' } })
    expect(vi.mocked(net.request).mock.calls[0]?.[0]).toMatchObject({ url: 'http://provider.example/score/provider.json', session: ROUTE })
    expect(net.fetch).not.toHaveBeenCalled()
  })

  it('reads a missing file and a refusal from the route as such', async () => {
    respondWith(404, '')
    respondWith(502, '')
    expect(await netFetchJson('http://provider.example/a.json', APP)).toEqual({ kind: 'missing' })
    expect(await netFetchJson('http://provider.example/b.json', APP)).toMatchObject({ kind: 'failed' })
  })

  it('does not leave at all when the route cannot be had', async () => {
    setLookupSessionSource(async () => { throw new Error('no route') })

    expect(await netFetchJson('http://provider.example/a.json', APP)).toMatchObject({ kind: 'failed' })

    expect(net.request).not.toHaveBeenCalled()
    expect(net.fetch).not.toHaveBeenCalled()
  })

  it('goes the ordinary way for a lookup that is not about a routed app', async () => {
    vi.mocked(net.fetch).mockResolvedValueOnce(new Response('{"a":1}', { status: 200 }))

    expect(await netFetchJson('http://provider.example/a.json', 'https://other.example')).toEqual({ kind: 'ok', body: { a: 1 } })

    expect(net.request).not.toHaveBeenCalled()
  })
})

describe('netFetchJson while the whole browser is on the tunnel', () => {
  const OFF_SESSION = { name: 'system' } as unknown as Session
  const tunnel = vi.fn(async () => new Response('{"through":"tunnel"}', { status: 200 }))
  const direct = vi.fn(async () => new Response('{"through":"direct"}', { status: 200 }))
  beforeEach(() => {
    tunnel.mockClear()
    direct.mockClear()
    setOwnRequests({ everywhere: () => true, isRouted: (origin) => origin !== 'https://off.example', tunnel, direct, directSession: () => OFF_SESSION })
    setDirectLookupSource(() => OFF_SESSION)
    vi.mocked(net.fetch).mockResolvedValue(new Response('{"through":"default"}', { status: 200 }))
  })

  it('sends a lookup that is about no origin (an install, an update check) through the tunnel, never direct', async () => {
    expect(await netFetchJson('http://provider.example/a.json')).toEqual({ kind: 'ok', body: { through: 'tunnel' } })
    expect(tunnel).toHaveBeenCalledTimes(1)
    expect(net.fetch).not.toHaveBeenCalled()
  })

  it('still sends a lookup about a site set to off on the system\'s proxy', async () => {
    const fetchOnSession = vi.fn(async () => new Response('{"through":"off"}', { status: 200 }))
    setDirectLookupSource(() => ({ fetch: fetchOnSession }) as unknown as Session)
    expect(await netFetchJson('http://provider.example/a.json', 'https://off.example')).toEqual({ kind: 'ok', body: { through: 'off' } })
    expect(tunnel).not.toHaveBeenCalled()
  })
})

describe('netFetchJson, for a provider the verifier serves', () => {
  const resolveProxy = vi.mocked(session.defaultSession.resolveProxy)
  // The session remembers its answers for a few seconds; each test sets its own.

  it('is not asked when the session it would be asked in uses a proxy, which would see the name', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    resolveProxy.mockResolvedValue('PROXY 127.0.0.1:3128')

    expect(await netFetchJson('https://scores.eth/provider.json')).toMatchObject({ kind: 'failed' })

    expect(net.fetch).not.toHaveBeenCalled()
  })

  it('is asked when the session sends the name to the verifier', async () => {
    resolveProxy.mockResolvedValue('DIRECT')
    respondWith(200, '{"a":1}')

    expect(await netFetchJson('https://scores-direct.eth/provider.json')).toEqual({ kind: 'ok', body: { a: 1 } })
  })
})

describe('netFetchJson, when a provider the verifier serves answers with a redirect', () => {
  const asked: Array<{ url: string, redirect: string, headers: string[] }> = []

  /** Each request answers in turn: a string is a redirect to it, `null` is the JSON file. */
  function answers (...hops: Array<string | null>): void {
    asked.length = 0
    vi.mocked(net.request).mockImplementation(((options: { url: string, redirect: string }) => {
      const hop = hops[asked.length]
      const sent = { url: options.url, redirect: options.redirect, headers: [] as string[] }
      asked.push(sent)
      const request = new EventEmitter() as EventEmitter & { end: () => void, abort: () => void, setHeader: (name: string) => void }
      request.abort = () => {}
      request.setHeader = (name) => { sent.headers.push(name.toLowerCase()) }
      request.end = () => {
        queueMicrotask(() => {
          if (typeof hop === 'string') { request.emit('redirect', 302, 'GET', hop, {}); return }
          const answer = Readable.from([Buffer.from('{"a":1}')]) as Readable & { statusCode: number, headers: Record<string, string> }
          answer.statusCode = 200
          answer.headers = {}
          request.emit('response', answer)
        })
      }
      return request
    }) as never)
  }

  const marked = (): boolean[] => asked.map((request) => request.headers.includes(OWN_READ_HEADER))

  beforeEach(() => { vi.mocked(session.defaultSession.resolveProxy).mockResolvedValue('DIRECT') })

  for (const [way, origin] of [['the ordinary way', undefined], ["an app's route", APP]] as const) {
    it(`follows it by ${way}, marking only the requests that go to the verifier`, async () => {
      answers('https://scores-hop.eth/b.json', 'https://web.example/c.json', null)

      expect(await netFetchJson('https://scores-hop.eth/a.json', origin)).toEqual({ kind: 'ok', body: { a: 1 } })

      expect(asked.map((request) => request.url)).toEqual(['https://scores-hop.eth/a.json', 'https://scores-hop.eth/b.json', 'https://web.example/c.json'])
      expect(asked.every((request) => request.redirect === 'manual')).toBe(true)
      expect(marked()).toEqual([true, true, false])
    })
  }

  it('gives up on a loop of redirects', async () => {
    answers(...new Array<string>(40).fill('https://scores-loop.eth/a.json'))

    expect(await netFetchJson('https://scores-loop.eth/a.json')).toMatchObject({ kind: 'failed' })

    expect(asked.length).toBeLessThanOrEqual(21)
  })
})
