import { describe, expect, it } from 'vitest'
import { NETWORK_FAILED, NETWORK_TIMED_OUT, closedPortRefusal, dialRefusal, dialTimedOut, endedBeforePeer, timedOutAtClosedPort, isOrivonError, mapIoError, mapTlsError } from '../io-errors.js'
import { fail } from '../errors.js'

describe('isOrivonError', () => {
  it('recognises a value fail() produced', () => {
    expect(isOrivonError(fail('denied', 'nope'))).toBe(true)
  })

  it('rejects a plain Error with no code', () => {
    expect(isOrivonError(new Error('boom'))).toBe(false)
  })

  it('rejects an Error whose code is not a real OrivonErrorCode', () => {
    const error = new Error('boom') as Error & { code: string }
    error.code = 'NOT_A_REAL_CODE'

    expect(isOrivonError(error)).toBe(false)
  })

  it('rejects a non-Error value even if it happens to carry a valid code and the right name', () => {
    expect(isOrivonError({ name: 'OrivonError', code: 'denied', message: 'nope' })).toBe(false)
  })

  it('rejects null and undefined', () => {
    expect(isOrivonError(null)).toBe(false)
    expect(isOrivonError(undefined)).toBe(false)
  })
})

describe('mapIoError', () => {
  it('maps a raw errno to its documented OrivonErrorCode', () => {
    const error = new Error('boom') as Error & { code: string }
    error.code = 'ENOENT'

    const mapped = mapIoError(error, 'fs')

    expect(mapped.code).toBe('notFound')
    expect(mapped.platformCode).toBe('ENOENT')
  })

  it.each([
    ['ECONNREFUSED', 'unreachable'],
    ['EHOSTUNREACH', 'unreachable'],
    ['ENETUNREACH', 'unreachable'],
    ['ENOTFOUND', 'unreachable'],
    ['EAI_AGAIN', 'unreachable'],
    ['ETIMEDOUT', 'timeout'],
    ['ECONNRESET', 'reset'],
    ['EPIPE', 'reset'],
    ['EMFILE', 'limit'],
    ['ENFILE', 'limit'],
    ['ENOSPC', 'limit'],
    ['EDQUOT', 'limit'],
    ['EACCES', 'denied'],
    ['EPERM', 'denied'],
    ['EEXIST', 'exists']
  ] as const)('maps %s to %s', (errno, code) => {
    expect(mapIoError({ code: errno }, 'net').code).toBe(code)
  })

  it('lets an error this broker already produced pass through unchanged', () => {
    const original = fail('revoked', 'the grant was revoked mid-flight')

    expect(mapIoError(original, 'net')).toBe(original)
  })

  it('falls back to \'internal\' for an errno not in the table', () => {
    const mapped = mapIoError({ code: 'EWEIRD' }, 'fs')

    expect(mapped.code).toBe('internal')
    expect(mapped.platformCode).toBe('EWEIRD')
  })

  it('falls back to \'internal\' for a value carrying no errno at all', () => {
    const mapped = mapIoError(new Error('no code here'), 'net')

    expect(mapped.code).toBe('internal')
    expect(mapped.platformCode).toBeUndefined()
  })

  it('writes a fresh message rather than forwarding the raw one, per kind', () => {
    expect(mapIoError({ code: 'ENOENT' }, 'fs').message).toBe('the filesystem operation failed')
    expect(mapIoError({ code: 'ECONNRESET' }, 'net').message).toBe('the network operation failed')
  })
})

describe('mapTlsError', () => {
  // net.connectSecure's own contract (src/contracts/capability-api.ts): a
  // failed handshake or a certificate/hostname mismatch is 'unreachable'
  // with a real platformCode, never 'denied' -- the attempt was one the app
  // was permitted to make.
  it.each([
    'ERR_TLS_CERT_ALTNAME_INVALID',
    'CERT_HAS_EXPIRED',
    'DEPTH_ZERO_SELF_SIGNED_CERT',
    'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
    'ECONNREFUSED'
  ])('maps %s to unreachable, keeping it as platformCode', (code) => {
    const mapped = mapTlsError({ code })

    expect(mapped.code).toBe('unreachable')
    expect(mapped.platformCode).toBe(code)
  })

  it('falls back to \'unreachable\' with no platformCode for a value carrying no code at all', () => {
    const mapped = mapTlsError(new Error('no code here'))

    expect(mapped.code).toBe('unreachable')
    expect(mapped.platformCode).toBeUndefined()
  })

  it('lets an error this broker already produced pass through unchanged -- a revoked grant mid-handshake is not a TLS failure', () => {
    const original = fail('revoked', 'the grant was revoked mid-flight')

    expect(mapTlsError(original)).toBe(original)
  })

  it('writes a fresh message rather than forwarding the raw TLS error text', () => {
    expect(mapTlsError({ code: 'CERT_HAS_EXPIRED', message: 'raw openssl text' }).message)
      .not.toContain('raw openssl text')
  })

  // A dial that never reached the handshake -- no DNS answer, no route, a
  // closed port -- is not a TLS failure, and a message saying it is sends
  // whoever reads it to look at certificates. Measured against two dead
  // hosts: ENOTFOUND-then-loopback gave ECONNREFUSED, a downed one
  // EHOSTUNREACH.
  it.each(['ENOTFOUND', 'ECONNREFUSED', 'EHOSTUNREACH', 'ETIMEDOUT'])(
    'says %s failed on the network, not in the handshake, and keeps the code unreachable',
    (code) => {
      const mapped = mapTlsError({ code })

      expect(mapped.code).toBe('unreachable')
      expect(mapped.platformCode).toBe(code)
      expect(mapped.message).toBe('the network operation failed')
    }
  )

  it.each(['CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'ERR_SSL_WRONG_VERSION_NUMBER'])(
    'keeps "the secure connection failed" for %s, a failure in the handshake itself',
    (code) => {
      expect(mapTlsError({ code }).message).toBe('the secure connection failed')
    }
  )

  it('does not read an inherited property name as a network errno', () => {
    expect(mapTlsError({ code: 'constructor' }).message).toBe('the secure connection failed')
  })
})

describe('the words of a refused or failed dial', () => {
  const adapterRefusal = (): unknown => fail('unreachable', 'could not connect to 127.0.0.1:23457', undefined, 'ECONNREFUSED')

  it('answers a port held for another principal in the words a raw ECONNREFUSED is mapped to, and as the adapter\'s own refusal of a closed port is worded', () => {
    const seen = (error: { code: string, message: string, platformCode?: string }) => ({ code: error.code, message: error.message, platformCode: error.platformCode })

    expect(seen(closedPortRefusal())).toEqual({ code: 'unreachable', message: NETWORK_FAILED, platformCode: 'ECONNREFUSED' })
    expect(seen(closedPortRefusal())).toEqual(seen(mapIoError({ code: 'ECONNREFUSED' }, 'net')))
    expect(seen(closedPortRefusal())).toEqual(seen(mapTlsError({ code: 'ECONNREFUSED' })))
    expect(seen(closedPortRefusal())).toEqual(seen(mapIoError(dialRefusal(adapterRefusal()), 'net')))
  })

  it('takes the address and the port out of an unreachable the adapter worded, keeping its code and the system\'s word', () => {
    const worded = dialRefusal(adapterRefusal()) as { code: string, message: string, platformCode?: string }

    expect([worded.code, worded.message, worded.platformCode]).toEqual(['unreachable', NETWORK_FAILED, 'ECONNREFUSED'])
  })

  it('leaves every other rejection as it came: another code keeps its words, a raw error is left to mapIoError', () => {
    const timeout = fail('timeout', 'connecting to port 23457 exceeded 30000ms')
    const raw = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:23457'), { code: 'ECONNREFUSED' })

    expect(dialRefusal(timeout)).toBe(timeout)
    expect(dialRefusal(raw)).toBe(raw)
  })

  it('takes the port out of the timeout of a dial of the port kept closed, keeping its code and the system\'s word, and leaves another rejection as it came', () => {
    const worded = timedOutAtClosedPort(fail('timeout', 'connecting to port 23999 exceeded 30000ms', undefined, 'ETIMEDOUT')) as { code: string, message: string, platformCode?: string }
    const revoked = fail('revoked', 'the dial was abandoned')

    expect([worded.code, worded.message, worded.platformCode]).toEqual(['timeout', NETWORK_TIMED_OUT, 'ETIMEDOUT'])
    expect(NETWORK_TIMED_OUT).not.toMatch(/\d/)
    expect(timedOutAtClosedPort(revoked)).toBe(revoked)
  })

  it('tells a dial that gave up waiting from every other rejection', () => {
    expect(dialTimedOut(fail('timeout', 'connecting to port 23457 exceeded 30000ms'))).toBe(true)
    expect(dialTimedOut(fail('unreachable', 'could not connect'))).toBe(false)
    expect(dialTimedOut(Object.assign(new Error('timed out'), { code: 'ETIMEDOUT', syscall: 'connect' }))).toBe(false)
    expect(dialTimedOut(null)).toBe(false)
  })
})

describe('whether a secure dial ended before a peer answered', () => {
  it('is so for a refusal the broker or an adapter made itself, whatever its code', () => {
    for (const code of ['invalid', 'timeout', 'revoked', 'unreachable'] as const) expect(endedBeforePeer(fail(code, 'the dial ended'))).toBe(true)
  })

  it('is so for the system\'s own failure to connect, and for none other', () => {
    expect(endedBeforePeer(Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED', syscall: 'connect' }))).toBe(true)
    expect(endedBeforePeer(Object.assign(new Error('certificate'), { code: 'DEPTH_ZERO_SELF_SIGNED_CERT' }))).toBe(false)
    expect(endedBeforePeer(Object.assign(new Error('reset'), { code: 'ECONNRESET', syscall: 'read' }))).toBe(false)
    expect(endedBeforePeer(new Error('boom'))).toBe(false)
    expect(endedBeforePeer(null)).toBe(false)
    expect(endedBeforePeer(undefined)).toBe(false)
  })
})
