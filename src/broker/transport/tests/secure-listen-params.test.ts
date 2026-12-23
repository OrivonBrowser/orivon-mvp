// net.listenSecure's payload validation at the trust boundary: the same caps and
// the same rule as connectSecure's (a refusal names the option and the rule,
// never the value), over the listener's own set of options.

import { describe, expect, it } from 'vitest'
import { SECURE_CONNECT_LIMITS } from '../secure-connect-params.js'
import { parseSecureListenParams, SECURE_LISTEN_LIMITS } from '../secure-listen-params.js'

const BASE = { port: 8443, cert: 'CERT', key: 'KEY' }

function problemOf (payload: unknown): string {
  const parsed = parseSecureListenParams(payload)
  if (parsed.ok) throw new Error('expected a refusal')
  return parsed.problem
}

describe('accepts every documented option', () => {
  it('passes a full, well-formed payload through as-is', () => {
    const payload = {
      port: 0,
      scope: 'network',
      family: 'both',
      cert: 'CERT',
      key: 'KEY',
      passphrase: 'pw',
      ca: ['-----BEGIN CERTIFICATE-----\nA\n-----END CERTIFICATE-----\n'],
      requestCert: true,
      rejectUnauthorized: false,
      alpnProtocols: ['h2', 'http/1.1']
    }

    expect(parseSecureListenParams(payload)).toEqual({ ok: true, params: payload })
  })

  it('accepts a pfx bundle in place of cert and key', () => {
    const payload = { port: 8443, pfx: new Uint8Array([1, 2, 3]), passphrase: 'pw' }

    expect(parseSecureListenParams(payload)).toEqual({ ok: true, params: payload })
  })

  it('accepts cert and key alone, and ca as a single string', () => {
    expect(parseSecureListenParams(BASE)).toEqual({ ok: true, params: BASE })
    expect(parseSecureListenParams({ ...BASE, ca: 'PEM' })).toEqual({ ok: true, params: { ...BASE, ca: 'PEM' } })
  })

  it('drops an option explicitly set to undefined rather than forwarding the key', () => {
    const parsed = parseSecureListenParams({ ...BASE, scope: undefined, ca: undefined, requestCert: undefined })

    expect(parsed).toEqual({ ok: true, params: BASE })
    expect(parsed.ok && ('scope' in parsed.params || 'ca' in parsed.params)).toBe(false)
  })
})

describe('refuses a bad shape, naming what is wrong', () => {
  it.each([
    ['a non-object payload', null, /object/],
    ['an array payload', [], /object/],
    ['a missing port', { cert: 'C', key: 'K' }, /port/],
    ['a string port', { ...BASE, port: '8443' }, /port/],
    ['a fractional port', { ...BASE, port: 80.5 }, /port/],
    ['a negative port', { ...BASE, port: -1 }, /port/],
    ['a port past 65535', { ...BASE, port: 65536 }, /port/],
    ['a scope that is neither local nor network', { ...BASE, scope: 'world' }, /scope/],
    ['a numeric scope', { ...BASE, scope: 1 }, /scope/],
    ['an unknown option', { ...BASE, SNICallback: 'x' }, /SNICallback/],
    ['a connect-only option', { ...BASE, servername: 'a.example' }, /servername/],
    ['a host (the listener has none)', { ...BASE, host: 'a.example' }, /host/],
    ['requestCert as a string', { ...BASE, requestCert: 'true' }, /requestCert/],
    ['rejectUnauthorized as a number', { ...BASE, rejectUnauthorized: 0 }, /rejectUnauthorized/],
    ['ca as a number', { ...BASE, ca: 1 }, /ca/],
    ['ca holding a non-string', { ...BASE, ca: ['PEM', 1] }, /ca/],
    ['cert as bytes', { ...BASE, cert: new Uint8Array(1) }, /cert/],
    ['key as a number', { ...BASE, key: 5 }, /key/],
    ['pfx as a string', { port: 1, pfx: 'bundle' }, /pfx/],
    ['passphrase as a number', { ...BASE, passphrase: 1234 }, /passphrase/],
    ['alpnProtocols as a string', { ...BASE, alpnProtocols: 'h2' }, /alpnProtocols/],
    ['an empty ALPN entry', { ...BASE, alpnProtocols: [''] }, /alpnProtocols/],
    ['an ALPN entry with a control character', { ...BASE, alpnProtocols: ['h2\n'] }, /alpnProtocols/]
  ])('%s', (_label, payload, expected) => {
    expect(problemOf(payload)).toMatch(expected)
  })
})

describe('requires credentials, and in one form only', () => {
  it.each([
    ['no credentials at all', { port: 8443 }],
    ['a cert without a key', { port: 8443, cert: 'C' }],
    ['a key without a cert', { port: 8443, key: 'K' }],
    ['a passphrase alone', { port: 8443, passphrase: 'pw' }],
    ['ca alone', { port: 8443, ca: 'PEM' }]
  ])('%s', (_label, payload) => {
    expect(problemOf(payload)).toMatch(/cert and key, or pfx/)
  })

  it.each([
    ['pfx with cert', { port: 8443, pfx: new Uint8Array(1), cert: 'C' }],
    ['pfx with key', { port: 8443, pfx: new Uint8Array(1), key: 'K' }]
  ])('refuses %s: pfx is the alternative to them, not an addition', (_label, payload) => {
    expect(problemOf(payload)).toMatch(/pfx/)
  })
})

describe('refuses an oversized option, so one call cannot make the main process parse megabytes', () => {
  const L = SECURE_CONNECT_LIMITS

  it.each([
    ['cert', { ...BASE, cert: 'x'.repeat(L.pemChars + 1) }],
    ['key', { ...BASE, key: 'x'.repeat(L.pemChars + 1) }],
    ['ca (one string)', { ...BASE, ca: 'x'.repeat(SECURE_LISTEN_LIMITS.caTotalChars + 1) }],
    ['ca (too many entries)', { ...BASE, ca: Array.from({ length: L.caEntries + 1 }, () => 'PEM') }],
    ['pfx', { port: 1, pfx: new Uint8Array(L.pfxBytes + 1) }],
    ['passphrase', { ...BASE, passphrase: 'x'.repeat(L.passphraseChars + 1) }],
    ['alpnProtocols (too many)', { ...BASE, alpnProtocols: Array.from({ length: L.alpnEntries + 1 }, (_, i) => `p${String(i)}`) }],
    ['alpnProtocols (an entry too long)', { ...BASE, alpnProtocols: ['x'.repeat(L.alpnEntryChars + 1)] }]
  ])('%s', (label, payload) => {
    expect(problemOf(payload)).toMatch(new RegExp(label.split(' ')[0] ?? ''))
  })

  it('accepts each option at exactly its limit', () => {
    const payload = {
      port: 8443,
      cert: 'x'.repeat(L.pemChars),
      key: 'x'.repeat(L.pemChars),
      ca: Array.from({ length: L.caEntries }, () => 'x'.repeat(Math.floor(SECURE_LISTEN_LIMITS.caTotalChars / L.caEntries))),
      passphrase: 'x'.repeat(L.passphraseChars),
      alpnProtocols: Array.from({ length: L.alpnEntries }, () => 'x'.repeat(L.alpnEntryChars))
    }

    expect(parseSecureListenParams(payload).ok).toBe(true)
    expect(parseSecureListenParams({ port: 1, pfx: new Uint8Array(L.pfxBytes) }).ok).toBe(true)
  })

  it('never echoes a refused value, so key material cannot reach a log or the page', () => {
    const secret = 'BEGIN-PRIVATE-KEY-SECRET'

    expect(problemOf({ ...BASE, key: secret.repeat(L.pemChars) })).not.toContain(secret)
    expect(problemOf({ ...BASE, cert: secret.repeat(L.pemChars) })).not.toContain(secret)
    expect(problemOf({ ...BASE, passphrase: secret.repeat(L.passphraseChars) })).not.toContain(secret)
    expect(problemOf({ ...BASE, ca: [secret, 7] })).not.toContain(secret)
    expect(problemOf({ ...BASE, scope: secret })).not.toContain(secret)
    expect(problemOf({ cert: secret, key: secret })).not.toContain(secret)
  })
})

describe('a listener\'s ca is the clients\' roots, so it is capped well below what a dial may trust', () => {
  it('is at most 64 KiB in all, where connectSecure allows 512 KiB', () => {
    expect(SECURE_LISTEN_LIMITS.caTotalChars).toBe(64 * 1024)
    expect(SECURE_CONNECT_LIMITS.caTotalChars).toBe(512 * 1024)
  })

  it('refuses a ca of 64 KiB and one character, as a string or as entries summing to it', () => {
    const over = SECURE_LISTEN_LIMITS.caTotalChars + 1

    expect(problemOf({ ...BASE, ca: 'x'.repeat(over) })).toMatch(/ca exceeds 65536 characters in total/)
    expect(problemOf({ ...BASE, ca: ['x'.repeat(over - 1), 'y'] })).toMatch(/ca exceeds 65536 characters in total/)
  })

  it('accepts a ca of exactly 64 KiB', () => {
    expect(parseSecureListenParams({ ...BASE, ca: 'x'.repeat(SECURE_LISTEN_LIMITS.caTotalChars) }).ok).toBe(true)
  })
})

describe('refuses credentials with nothing in them, before any port is bound', () => {
  it.each([
    ['an empty cert', { port: 8443, cert: '', key: 'K' }, /cert must not be empty/],
    ['an empty key', { port: 8443, cert: 'C', key: '' }, /key must not be empty/],
    ['an empty cert and key', { port: 8443, cert: '', key: '' }, /must not be empty/],
    ['an empty pfx', { port: 8443, pfx: new Uint8Array(0) }, /pfx must not be empty/],
    ['an empty ca string', { ...BASE, ca: '' }, /ca entries must not be empty/],
    ['an empty ca entry among others', { ...BASE, ca: ['PEM', ''] }, /ca entries must not be empty/]
  ])('%s', (_label, payload, expected) => {
    expect(problemOf(payload)).toMatch(expected)
  })

  it('still lets a passphrase be empty: a bundle may be protected by the empty one', () => {
    expect(parseSecureListenParams({ port: 8443, pfx: new Uint8Array(1), passphrase: '' }).ok).toBe(true)
  })
})

describe('keeps a refusal short however long the offending name is', () => {
  it('cuts an unknown option\'s name to 64 characters', () => {
    const problem = problemOf({ ...BASE, ['k'.repeat(10_000)]: 1 })

    expect(problem).toContain(`'${'k'.repeat(64)}`)
    expect(problem).not.toContain('k'.repeat(65))
    expect(problem.length).toBeLessThan(120)
  })

  it('checks how many ca entries there are before looking inside them', () => {
    expect(problemOf({ ...BASE, ca: new Array<unknown>(SECURE_CONNECT_LIMITS.caEntries + 1).fill(1) })).toMatch(/ca exceeds 64 entries/)
  })
})
