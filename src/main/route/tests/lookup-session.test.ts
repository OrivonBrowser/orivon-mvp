import type { Session } from 'electron'
import { describe, expect, it, vi } from 'vitest'
import { lookupSessionFor, setLookupSessionSource } from '../lookup-session.js'

describe('the session for lookups about a routed app', () => {
  it('is none until main supplies one, and then follows it lookup by lookup', async () => {
    expect(await lookupSessionFor('https://one.example')).toBeUndefined()

    const routed = { fetch: async () => new Response('x') } as unknown as Session
    let on = false
    setLookupSessionSource(async (origin) => origin === 'https://one.example' && on ? routed : undefined)

    expect(await lookupSessionFor('https://one.example')).toBeUndefined()
    on = true
    expect(await lookupSessionFor('https://one.example')).toBe(routed)
    expect(await lookupSessionFor('https://two.example')).toBeUndefined()
  })

  it('passes on a rejection, so a routed app whose route is broken makes no lookup at all', async () => {
    setLookupSessionSource(async () => { throw new Error('no route') })
    await expect(lookupSessionFor('https://one.example')).rejects.toThrow('no route')
  })
})

describe('answering the front\'s challenge for a request made from main', () => {
  it('signs in to a front and cancels any other challenge', async () => {
    const { answerRouteChallenge, setRouteChallengeSource } = await import('../lookup-session.js')
    setRouteChallengeSource((info) => info.isProxy && info.port === 4040 ? { username: 'orivon', password: 'secret' } : undefined)
    const signedIn = vi.fn()
    const cancelled = vi.fn()

    answerRouteChallenge({ isProxy: true, host: '127.0.0.1', port: 4040 }, signedIn)
    answerRouteChallenge({ isProxy: true, host: '127.0.0.1', port: 5050 }, cancelled)

    expect(signedIn).toHaveBeenCalledWith('orivon', 'secret')
    expect(cancelled).toHaveBeenCalledWith()
  })

  it('signs in only where the given source answers, never to a front the route source would answer for', async () => {
    const { answerChallengeOnly, setRouteChallengeSource } = await import('../lookup-session.js')
    setRouteChallengeSource((info) => info.isProxy && info.port === 4040 ? { username: 'orivon', password: 'front' } : undefined)
    let relay: ((info: { isProxy: boolean, host: string, port: number }) => { username: string, password: string } | undefined) | undefined
    const answer = answerChallengeOnly(() => relay)
    const front = vi.fn()
    const none = vi.fn()
    const relayed = vi.fn()

    answer({ isProxy: true, host: '127.0.0.1', port: 4040 }, front)
    answer({ isProxy: true, host: '127.0.0.1', port: 6060 }, none)
    relay = (info) => info.isProxy && info.port === 6060 ? { username: 'orivon', password: 'relay' } : undefined
    answer({ isProxy: true, host: '127.0.0.1', port: 6060 }, relayed)
    answer({ isProxy: true, host: '127.0.0.1', port: 4040 }, front)

    expect(front.mock.calls).toEqual([[], []])
    expect(none).toHaveBeenCalledWith()
    expect(relayed).toHaveBeenCalledWith('orivon', 'relay')
  })

  it('asks for the person\'s answer to a proxy that is no front, and to nothing that is no proxy or names no request', async () => {
    const { answerChallengeOnly, answerRouteChallenge, setProxySignInSource, setRouteChallengeSource } = await import('../lookup-session.js')
    setRouteChallengeSource((info) => info.port === 4040 ? { username: 'orivon', password: 'front' } : undefined)
    const asked = vi.fn()
    setProxySignInSource((info, callback, request) => { asked(info.host, info.realm, request.url); callback('ann', 'right') })
    const request = { url: 'https://api.example/' }
    const proxy = { isProxy: true, host: 'proxy.corp', port: 3128, scheme: 'basic', realm: 'Corp' }
    const [own, direct, front, server, nameless] = [vi.fn(), vi.fn(), vi.fn(), vi.fn(), vi.fn()]
    answerRouteChallenge(proxy, own, request)
    answerChallengeOnly(() => undefined)(proxy, direct, request)
    answerRouteChallenge({ isProxy: true, host: '127.0.0.1', port: 4040 }, front, request)
    answerRouteChallenge({ ...proxy, isProxy: false }, server, request)
    answerRouteChallenge(proxy, nameless)
    expect(asked.mock.calls).toEqual([['proxy.corp', 'Corp', request.url], ['proxy.corp', 'Corp', request.url]])
    expect([own, direct].map((callback) => callback.mock.calls)).toEqual([[['ann', 'right']], [['ann', 'right']]])
    expect(front).toHaveBeenCalledWith('orivon', 'front')
    expect([server.mock.calls, nameless.mock.calls]).toEqual([[[]], [[]]])
  })
})
