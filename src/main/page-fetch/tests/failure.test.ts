import { describe, expect, it } from 'vitest'
import { fail } from '../../../broker/errors.js'
import { ConnectedInside, ProxyInside, ReachRefused } from '../../route/public-read/connection-watch.js'
import { failureOf, isFrontRefusal } from '../failure.js'

const open = { timedOut: false, pageLeft: false }

describe('what a read that did not answer tells the page', () => {
  it('keeps an error of the closed set as it is, with its platform code', () => {
    const own = fail('unavailable', 'x', undefined, 'not-synced')
    expect(failureOf(own, open)).toBe(own)
  })

  it.each([new ConnectedInside('connected-inside'), new ConnectedInside('unobserved'), new ProxyInside(), new ReachRefused('inside'), new ReachRefused('unresolved')])('is unavailable with no platform code for a fence\'s refusal: %s', (refusal) => {
    const failure = failureOf(refusal, open)
    expect(failure.code).toBe('unavailable')
    expect(failure.platformCode).toBeUndefined()
  })

  it('is unavailable with no platform code for a request the session\'s own listener cancelled', () => {
    const failure = failureOf(new Error('net::ERR_BLOCKED_BY_CLIENT'), open)
    expect(failure).toMatchObject({ code: 'unavailable' })
    expect(failure.platformCode).toBeUndefined()
  })

  it('knows the refusal of a front by the network\'s code for it, and no other failure', () => {
    expect(isFrontRefusal(new Error('net::ERR_TUNNEL_CONNECTION_FAILED'))).toBe(true)
    expect(isFrontRefusal(new Error('net::ERR_CONNECTION_REFUSED'))).toBe(false)
    expect(isFrontRefusal('ERR_TUNNEL_CONNECTION_FAILED')).toBe(false)
  })

  it('is timeout for the head deadline and closed for the page leaving, whatever error the abort raised, and the fence before either', () => {
    const aborted = new DOMException('aborted', 'AbortError')
    expect(failureOf(aborted, { timedOut: true, pageLeft: false })).toMatchObject({ code: 'timeout' })
    expect(failureOf(aborted, { timedOut: false, pageLeft: true })).toMatchObject({ code: 'closed' })
    expect(failureOf(new ConnectedInside('connected-inside'), { timedOut: false, pageLeft: true })).toMatchObject({ code: 'unavailable' })
  })

  it('is unreachable with the network\'s own code for a failure of the network, and with none when the error names none', () => {
    expect(failureOf(new Error('net::ERR_NAME_NOT_RESOLVED'), open)).toMatchObject({ code: 'unreachable', platformCode: 'ERR_NAME_NOT_RESOLVED' })
    expect(failureOf(new Error('net::ERR_CERT_AUTHORITY_INVALID (-202)'), open)).toMatchObject({ code: 'unreachable', platformCode: 'ERR_CERT_AUTHORITY_INVALID' })
    const unnamed = failureOf(new TypeError('odd'), open)
    expect(unnamed).toMatchObject({ code: 'unreachable' })
    expect(unnamed.platformCode).toBeUndefined()
    expect(failureOf('a string', open)).toMatchObject({ code: 'unreachable' })
  })
})
