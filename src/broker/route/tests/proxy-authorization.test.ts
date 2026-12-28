// What a proxy's challenge is read as, and the header that answers it. The Digest answers are checked by a proxy that computes
// them by itself (proxy-upstream-sign-in.test.ts) and by the worked example of RFC 7616's own algorithm below.

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { answersPerConnection, proxyAuthorization, readProxyChallenge } from '../proxy-authorization.js'

const LOGIN = { username: 'Mufasa', password: 'Circle of Life' }

describe('the challenge a proxy asks with', () => {
  it('is Basic with its realm, however the line is written', () => {
    for (const line of ['Basic realm="corp"', 'basic Realm = "corp" , charset="UTF-8"', 'BASIC realm=corp']) {
      expect(readProxyChallenge([line]), line).toEqual({ kind: 'basic', realm: 'corp', stronger: false })
    }
    expect(readProxyChallenge(['Basic realm="a \\"b\\", c=\\\\d"'])?.realm).toBe('a "b", c=\\d')
    expect(readProxyChallenge(['Basic'])).toEqual({ kind: 'basic', realm: '', stronger: false })
  })

  it('is the Digest one when both are offered, in one line or two', () => {
    const digest = 'Digest realm="corp", nonce="n1", qop="auth,auth-int", algorithm=SHA-256, opaque="o"'
    for (const lines of [[`Basic realm="corp", ${digest}`], ['Basic realm="corp"', digest]]) {
      expect(readProxyChallenge(lines)).toEqual({ kind: 'digest', realm: 'corp', stronger: false, digest: { nonce: 'n1', opaque: 'o', algorithm: 'SHA-256', qop: true, stale: false } })
    }
  })

  it('is never Basic because the Digest beside it cannot be answered', () => {
    for (const digest of ['Digest realm="corp", nonce="n", algorithm=SHA-512-256', 'Digest realm="corp"', 'Digest realm="corp", nonce="n", qop="auth-int"', 'Digest realm="caf\u00e9", nonce="n"']) {
      expect(readProxyChallenge([digest, 'Basic realm="corp"']), digest).toBeUndefined()
    }
  })

  it('knows only the algorithms it names, whatever an object inherits', () => {
    for (const algorithm of ['constructor', 'toString', '__proto__', 'hasOwnProperty-sess']) {
      expect(readProxyChallenge([`Digest realm="corp", nonce="n", algorithm=${algorithm}`]), algorithm).toBeUndefined()
    }
  })

  it('says when the proxy offers a kind a browser takes first', () => {
    expect(readProxyChallenge(['Negotiate', 'NTLM', 'Basic realm="corp"'])).toMatchObject({ kind: 'basic', stronger: true })
    expect(readProxyChallenge(['Negotiate, Basic realm="corp"'])).toMatchObject({ kind: 'basic', stronger: true })
    expect(readProxyChallenge(['Negotiate oYIB/Q==', 'NTLM TlRMTVNTUAAC=='])).toBeUndefined()
  })

  it('is nothing when nothing here can answer it, or it carries a character no header may', () => {
    for (const line of ['', 'Bearer realm="x"', '="x"', 'Basic realm="a\u0000b"']) expect(readProxyChallenge([line]), line).toBeUndefined()
    expect(readProxyChallenge([])).toBeUndefined()
  })
})

describe('the header that answers it', () => {
  it('is the pair in base64 for Basic, in UTF-8', () => {
    const header = proxyAuthorization({ kind: 'basic', realm: 'corp', stronger: false }, { username: 'zo\u00eb', password: 'p:\u20ac' }, '1.2.3.4:443')
    expect(Buffer.from(header?.replace('Basic ', '') ?? '', 'base64').toString('utf8')).toBe('zo\u00eb:p:\u20ac')
  })

  it('is RFC 7616\'s Digest for the CONNECT, counted, and never the password', () => {
    const challenge = readProxyChallenge(['Digest realm="http-auth@example.org", nonce="7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v", qop="auth", algorithm=MD5, opaque="FQhe/qaU925kfnzjCev0ciny7QMkPqMAFRtzCUYo5tdS"'])
    const header = proxyAuthorization(challenge ?? (() => { throw new Error('not read') })(), LOGIN, 'peer.example:4001', 10, 'f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ') ?? ''
    // RFC 7616 section 3.9.1's own H(A1) for this user, realm and password.
    const a1 = '3d78807defe7de2157e2b0b6573a855f'
    expect(createHash('md5').update('Mufasa:http-auth@example.org:Circle of Life').digest('hex')).toBe(a1)
    const a2 = createHash('md5').update('CONNECT:peer.example:4001').digest('hex')
    const response = createHash('md5').update(`${a1}:7ypf/xlj9XXwfDPEoM4URrv/xwf94BcCAzFZH4GiTo0v:0000000a:f2/wE4q74E6zIJEtWaHKaf5wv/H5QzzpXusqGemxURZJ:auth:${a2}`).digest('hex')
    expect(header).toContain(`response="${response}"`)
    expect(header).toContain('nc=0000000a')
    expect(header).toContain('uri="peer.example:4001"')
    expect(header).not.toContain('Circle')
  })

  it('cannot carry a username that would end the header', () => {
    const challenge = { kind: 'digest', realm: 'r', stronger: false, digest: { nonce: 'n', qop: true, stale: false } } as const
    expect(proxyAuthorization(challenge, { username: 'a\r\nHost: x', password: 'p' }, 'h:1')).toBeUndefined()
    expect(proxyAuthorization(challenge, { username: 'a"b\\c', password: 'p' }, 'h:1')).toContain('username="a\\"b\\\\c"')
  })
})

describe('a challenge only a connection can answer', () => {
  it.each([
    [['NTLM']],
    [['Negotiate']],
    [['negotiate YIIGZQYGKwYBBQUCoIIGWT']],
    [['ntlm TlRMTVNTUAABAAAAB4IIogAAAAAAAAAAAAAAAAAAAAAGAbEdAAAADw==']],
    [['Basic realm="corp"', 'NTLM']],
    [['Basic realm="corp", Negotiate']],
    [['NTLM, Negotiate']],
    [['Digest realm="corp", nonce="abc"', ' Negotiate ']]
  ])('is read from %j', (values) => {
    expect(answersPerConnection(values)).toBe(true)
  })

  it.each([
    [[]],
    [['Basic realm="corp"']],
    [['Digest realm="corp", nonce="abc", qop="auth"']],
    [['Bearer']],
    [['Basic realm="needs NTLM, then Negotiate"']],
    [['Basic realm=NTLM']],
    [['Basic realm="a\\" Negotiate"']],
    [['NTLMv2']],
    [['Negotiated']]
  ])('is not read from %j: the proxy remembers its client, or the sign-in is another scheme\'s', (values) => {
    expect(answersPerConnection(values)).toBe(false)
  })
})
