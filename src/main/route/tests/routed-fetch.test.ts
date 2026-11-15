import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import type { Net, Session } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { OWN_READ_HEADER } from '../../../loader/fetch/content-root.js'
import { setRouteChallengeSource } from '../lookup-session.js'
import { setOwnReadDecider } from '../own-read-decision.js'
import { fetchThroughRoute } from '../routed-fetch.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { deciderOver } from './own-read-decision.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing(); setOwnReadDecider(undefined) })

const SESSION = { name: 'route' } as unknown as Session

interface FakeRequest extends EventEmitter { end: () => void, abort: () => void, setHeader: (name: string, value: string) => void, headers: Record<string, string> }

function fakeNet (act: (request: FakeRequest) => void): { net: Pick<Net, 'request'>, options: unknown[] } {
  const options: unknown[] = []
  const net = {
    request: (given: unknown) => {
      options.push(given)
      const request = new EventEmitter() as FakeRequest
      request.end = () => { queueMicrotask(() => { act(request) }) }
      request.abort = () => { request.emit('error', new Error('aborted')) }
      request.headers = {}
      request.setHeader = (name, value) => { request.headers[name.toLowerCase()] = value }
      return request
    }
  } as unknown as Pick<Net, 'request'>
  return { net, options }
}

function answer (statusCode: number, body: string, headers: Record<string, string | string[]> = {}): Readable & { statusCode: number, headers: Record<string, string | string[]> } {
  const stream = Readable.from([Buffer.from(body)]) as Readable & { statusCode: number, headers: Record<string, string | string[]> }
  stream.statusCode = statusCode
  stream.headers = headers
  return stream
}

describe('a request made by main through an app\'s route', () => {
  it('asks in the route\'s session, with no credentials or cookies of the browser, and answers as a Response', async () => {
    const { net, options } = fakeNet((request) => { request.emit('response', answer(200, '{"ok":true}', { 'content-type': 'application/json', 'set-cookie': ['a=1', 'b=2'] })) })

    const response = await fetchThroughRoute(net, SESSION, 'https://score.example/x.json', new AbortController().signal)

    expect(options).toEqual([expect.objectContaining({ url: 'https://score.example/x.json', session: SESSION, credentials: 'omit', useSessionCookies: false })])
    expect(response.status).toBe(200)
    expect(response.headers.get('content-type')).toBe('application/json')
    expect(await response.json()).toEqual({ ok: true })
  })

  it('marks a read of a host the verifier serves and a front decided as the shell\'s own, and a read of any other host, or of one nobody has decided, not at all', async () => {
    const seen: Array<Record<string, string>> = []
    const { net } = fakeNet((request) => { seen.push(request.headers); request.emit('response', answer(200, '{}')) })
    NAME_ROUTER.record('score.eth', 'content', 'nym')

    await fetchThroughRoute(net, SESSION, 'https://score.eth/x.json', new AbortController().signal)
    await fetchThroughRoute(net, SESSION, 'https://score.example/x.json', new AbortController().signal)
    await fetchThroughRoute(net, SESSION, 'https://fresh.eth/x.json', new AbortController().signal)

    expect(seen[0]?.[OWN_READ_HEADER]).toMatch(/^[0-9a-f]{48}$/)
    expect(seen[1]?.[OWN_READ_HEADER]).toBeUndefined()
    expect(seen[2]?.[OWN_READ_HEADER]).toBeUndefined()
  })

  it('answers the front\'s proxy challenge itself, which the application\'s login event never sees for a request without web contents', async () => {
    setRouteChallengeSource((info) => info.port === 4040 ? { username: 'orivon', password: 'secret' } : undefined)
    const given = vi.fn()
    const { net } = fakeNet((request) => {
      request.emit('login', { isProxy: true, host: '127.0.0.1', port: 4040 }, given)
      request.emit('login', { isProxy: true, host: '127.0.0.1', port: 4041 }, given)
      request.emit('response', answer(200, 'ok'))
    })

    await fetchThroughRoute(net, SESSION, 'https://score.example/x.json', new AbortController().signal)

    expect(given.mock.calls).toEqual([['orivon', 'secret'], []])
  })

  it('rejects with the signal\'s reason when it fires, so a timeout is still a timeout', async () => {
    const { net } = fakeNet(() => {})
    const signal = AbortSignal.timeout(20)

    await expect(fetchThroughRoute(net, SESSION, 'https://score.example/x.json', signal)).rejects.toMatchObject({ name: 'TimeoutError' })
  })

  it('keeps the signal over the body: a body that stalls after the headers is cut off when it fires', async () => {
    const { net } = fakeNet((request) => {
      const stalled = new Readable({ read () {} }) as Readable & { statusCode: number, headers: Record<string, string> }
      stalled.statusCode = 200
      stalled.headers = {}
      request.emit('response', stalled)
    })
    const controller = new AbortController()

    const response = await fetchThroughRoute(net, SESSION, 'https://score.example/x.json', controller.signal)
    const reading = response.text()
    controller.abort(new Error('too slow'))

    await expect(reading).rejects.toThrow()
  })

  it('rejects at once for a signal that has already fired, without ending the request', async () => {
    const { net } = fakeNet(() => { throw new Error('the request was sent') })
    const fired = new AbortController()
    fired.abort(new Error('stop'))

    await expect(fetchThroughRoute(net, SESSION, 'https://score.example/x.json', fired.signal)).rejects.toThrow('stop')
  })

  it('rejects with the request\'s own error', async () => {
    const { net } = fakeNet((request) => { request.emit('error', new Error('ERR_PROXY_CONNECTION_FAILED')) })
    await expect(fetchThroughRoute(net, SESSION, 'https://score.example/x.json', new AbortController().signal)).rejects.toThrow('ERR_PROXY_CONNECTION_FAILED')
  })
})

describe('a read through an app\'s route of a name nobody has decided yet', () => {
  const read = async (url: string): Promise<Array<Record<string, string>>> => {
    const seen: Array<Record<string, string>> = []
    const { net } = fakeNet((request) => { seen.push(request.headers); request.emit('response', answer(200, '{}')) })
    await fetchThroughRoute(net, SESSION, url, new AbortController().signal)
    return seen
  }

  it('waits for the front of the route\'s session to decide it, and then carries the secret, which keeps the verifier from handing the read to the shell', async () => {
    const fronted = vi.fn(() => true)
    const { decider, asked } = deciderOver('content', fronted)
    setOwnReadDecider(decider)
    const seen = await read('https://fresh.eth/x.json')
    expect(fronted).toHaveBeenCalledWith(SESSION)
    expect(asked).toEqual(['fresh.eth'])
    expect(seen[0]?.[OWN_READ_HEADER]).toMatch(/^[0-9a-f]{48}$/)
  })

  it.each(['address', 'engine'] as const)('carries no secret when a front decided it %s, and a second read does not wait again', async (decision) => {
    const { decider, asked } = deciderOver(decision)
    setOwnReadDecider(decider)
    const first = await read('https://fresh.eth/x.json')
    const second = await read('https://fresh.eth/y.json')
    expect(asked).toEqual(['fresh.eth'])
    expect(first[0]?.[OWN_READ_HEADER]).toBeUndefined()
    expect(second[0]?.[OWN_READ_HEADER]).toBeUndefined()
  })

  it('is not waited for when the host is no name of the verifier', async () => {
    const { decider, asked } = deciderOver('content')
    setOwnReadDecider(decider)
    await read('https://score.example/x.json')
    expect(asked).toEqual([])
  })
})
