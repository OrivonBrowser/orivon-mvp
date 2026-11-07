import { describe, expect, it } from 'vitest'
import { callerKeyFromSenderFrame, isReservedPrincipalKey } from '../origin.js'
import { INTERNAL_PRINCIPALS, extensionPrincipal, integrationNetKey, integrationPrincipal, isInternalPrincipal, parsePrincipal, principalKind, siteOriginOf } from '../principal.js'

describe('parsePrincipal', () => {
  const ACCEPTED: ReadonlyArray<readonly [string, object]> = [
    ['https://bisq.eth', { kind: 'site', origin: 'https://bisq.eth' }],
    ['https://app.example:8443', { kind: 'site', origin: 'https://app.example:8443' }],
    ['http://localhost:3000', { kind: 'site', origin: 'http://localhost:3000' }],
    ['file:///home/me/page.html', { kind: 'site', origin: 'file:///home/me/page.html' }],
    ['integration:https://bisq.eth#bitcoin-node', { kind: 'integration', origin: 'https://bisq.eth', declarationId: 'bitcoin-node' }],
    ['integration:https://x.example:8443#a.b_c-1', { kind: 'integration', origin: 'https://x.example:8443', declarationId: 'a.b_c-1' }],
    ['internal:wallet', { kind: 'internal', name: 'wallet' }],
    ['internal:passwords', { kind: 'internal', name: 'passwords' }],
    ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', { kind: 'extension', id: 'abcdefghijklmnopabcdefghijklmnop' }]
  ]
  for (const [text, parsed] of ACCEPTED) {
    it(`reads ${text}`, () => {
      expect(parsePrincipal(text)).toEqual(parsed)
    })
  }

  const REFUSED: readonly string[] = [
    '', 'bisq.eth', 'https://bisq.eth/', 'https://bisq.eth/path', 'https://BISQ.eth', 'https://bisq.eth:443',
    'https://bisq.eth#frag', 'https://bisq.eth#internal:wallet', 'ipfs://bafy', 'data:text/html,x', 'javascript:alert(1)',
    'internal:', 'internal:Wallet', 'internal:wallet#x', 'internal:wal let', 'internal:https://bisq.eth', 'internal:' + 'a'.repeat(40),
    'integration:', 'integration:https://bisq.eth', 'integration:https://bisq.eth#', 'integration:https://bisq.eth#Bad Id',
    'integration:https://bisq.eth#A', 'integration:https://bisq.eth/#a', 'integration:https://bisq.eth/x#a',
    'integration:bisq.eth#a', 'integration:internal:wallet#a', 'integration:integration:https://a.eth#b#c',
    'integration:https://bisq.eth#a#b', 'integration:https://bisq.eth#' + 'a'.repeat(65),
    'Integration:https://bisq.eth#a', ' internal:wallet', 'internal:wallet ',
    'chrome-extension://abc', 'chrome-extension://', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop/popup.html',
    'chrome-extension://ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP', 'chrome-extension://abcdefghijklmnopabcdefghijklmnoq', 'chrome-extension://abcdefghijklmnopabcdefghijklmnopa',
    'chrome-extension://abcdefghijklmnopabcdefghijklmnop#x', 'Chrome-Extension://abcdefghijklmnopabcdefghijklmnop', 'integration:chrome-extension://abcdefghijklmnopabcdefghijklmnop#a',
    'internal:chrome-extension://abcdefghijklmnopabcdefghijklmnop'
  ]
  for (const text of REFUSED) {
    it(`refuses ${JSON.stringify(text.length > 50 ? `${text.slice(0, 30)}...` : text)}`, () => {
      expect(parsePrincipal(text)).toBeNull()
    })
  }

  it('refuses a value that is not a string', () => {
    for (const value of [undefined, null, 4, {}, ['internal:wallet']]) {
      expect(parsePrincipal(value as unknown as string)).toBeNull()
    }
  })

  it('never reads an origin containing # as a site', () => {
    expect(parsePrincipal('https://a.example#b')).toBeNull()
  })
})

describe('integrationPrincipal', () => {
  it('builds what parsePrincipal reads back', () => {
    const built = integrationPrincipal('https://bisq.eth', 'bitcoin-node')
    expect(built).toBe('integration:https://bisq.eth#bitcoin-node')
    expect(parsePrincipal(built!)).toEqual({ kind: 'integration', origin: 'https://bisq.eth', declarationId: 'bitcoin-node' })
  })

  it('refuses an origin that is not canonical, holds a # or names another principal', () => {
    for (const origin of ['https://bisq.eth/', 'bisq.eth', 'https://bisq.eth#a', 'internal:wallet', 'integration:https://a.eth#b', '']) {
      expect(integrationPrincipal(origin, 'node')).toBeNull()
    }
  })

  it('refuses a declaration id that is not a plain identifier', () => {
    for (const id of ['', 'A', 'a b', 'a#b', '-a', 'a'.repeat(65), 'a/b']) {
      expect(integrationPrincipal('https://bisq.eth', id)).toBeNull()
    }
  })

  it('refuses values that are not strings', () => {
    expect(integrationPrincipal(5 as unknown as string, 'a')).toBeNull()
    expect(integrationPrincipal('https://bisq.eth', undefined as unknown as string)).toBeNull()
  })
})

describe('principalKind and siteOriginOf', () => {
  it('name the kind, and a site\'s origin only for a site', () => {
    expect(principalKind('https://bisq.eth')).toBe('site')
    expect(principalKind('integration:https://bisq.eth#node')).toBe('integration')
    expect(principalKind('internal:wallet')).toBe('internal')
    expect(principalKind('chrome-extension://abcdefghijklmnopabcdefghijklmnop')).toBe('extension')
    expect(principalKind('nonsense')).toBeNull()
    expect(siteOriginOf('https://bisq.eth')).toBe('https://bisq.eth')
    expect(siteOriginOf('integration:https://bisq.eth#node')).toBeNull()
    expect(siteOriginOf('chrome-extension://abcdefghijklmnopabcdefghijklmnop')).toBeNull()
    expect(siteOriginOf('internal:wallet')).toBeNull()
    expect(siteOriginOf('nonsense')).toBeNull()
  })
})

describe('INTERNAL_PRINCIPALS', () => {
  it('names the main-process callers that skip code grants, each a well-formed internal principal', () => {
    expect([...INTERNAL_PRINCIPALS]).toEqual(['internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'internal:names'])
    for (const principal of INTERNAL_PRINCIPALS) expect(principalKind(principal)).toBe('internal')
  })

  it('recognises exactly the listed ones', () => {
    expect(isInternalPrincipal('internal:browser')).toBe(true)
    expect(isInternalPrincipal('internal:verifier')).toBe(true)
    expect(isInternalPrincipal('internal:passwords')).toBe(true)
    expect(isInternalPrincipal('internal:wallet')).toBe(true)
    expect(isInternalPrincipal('internal:payments')).toBe(true)
    expect(isInternalPrincipal('internal:ethfs')).toBe(true)
    expect(isInternalPrincipal('internal:ethfs ')).toBe(false)
    expect(isInternalPrincipal('internal:EthFS')).toBe(false)
    expect(isInternalPrincipal('internal:names')).toBe(true)
    expect(isInternalPrincipal('internal:names ')).toBe(false)
    expect(isInternalPrincipal('internal:payments ')).toBe(false)
    expect(isInternalPrincipal('internal:Payments')).toBe(false)
    expect(isInternalPrincipal('internal:wallet ')).toBe(false)
    expect(isInternalPrincipal('internal:Wallet')).toBe(false)
    expect(isInternalPrincipal('https://bisq.eth')).toBe(false)
    expect(isInternalPrincipal('integration:https://bisq.eth#verifier')).toBe(false)
    expect(isInternalPrincipal('internal:browser ')).toBe(false)
    expect(isInternalPrincipal('internal:passwords ')).toBe(false)
    expect(isInternalPrincipal('internal:Passwords')).toBe(false)
  })

  it.each(['internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs', 'internal:names'])('never speaks for %s from a sender frame, a payload or an integration door', (key) => {
    expect(isReservedPrincipalKey(key)).toBe(true)
    expect(callerKeyFromSenderFrame({ url: key, origin: key })).toBeNull()
    expect(callerKeyFromSenderFrame({ url: `https://x.example/${key}`, origin: key })).toBeNull()
    expect(callerKeyFromSenderFrame({ url: key, origin: 'file://' })).toBeNull()
    expect(callerKeyFromSenderFrame({ url: 'https://x.example/', origin: key })).toBeNull()
    expect(integrationPrincipal(key, 'passwords')).toBeNull()
    expect(integrationPrincipal(key, 'wallet')).toBeNull()
    expect(integrationPrincipal(key, 'payments')).toBeNull()
    expect(integrationPrincipal('https://x.example', key)).toBeNull()
    expect(parsePrincipal(`integration:${key}#passwords`)).toBeNull()
    expect(parsePrincipal(`${key}#x`)).toBeNull()
  })
})

describe('integrationNetKey', () => {
  it('answers an integration principal as itself, and nothing else', () => {
    expect(integrationNetKey('integration:https://bisq.eth#node')).toBe('integration:https://bisq.eth#node')
    for (const text of ['https://bisq.eth', 'internal:browser', 'integration:https://bisq.eth', 'integration:https://bisq.eth/#node', 'integration:https://bisq.eth#Node', 'integration:integration:https://a.eth#b#c', ' integration:https://bisq.eth#node', '']) {
      expect(integrationNetKey(text)).toBeNull()
    }
  })
})

describe('extensionPrincipal', () => {
  it('builds what parsePrincipal reads back, and refuses an id that is not 32 letters a to p', () => {
    const built = extensionPrincipal('abcdefghijklmnopabcdefghijklmnop')
    expect(built).toBe('chrome-extension://abcdefghijklmnopabcdefghijklmnop')
    expect(parsePrincipal(built ?? '')).toEqual({ kind: 'extension', id: 'abcdefghijklmnopabcdefghijklmnop' })
    for (const id of ['', 'abc', 'abcdefghijklmnopabcdefghijklmnoq', 'ABCDEFGHIJKLMNOPABCDEFGHIJKLMNOP', 'abcdefghijklmnopabcdefghijklmnop/x']) {
      expect(extensionPrincipal(id)).toBeNull()
    }
    expect(extensionPrincipal(5 as unknown as string)).toBeNull()
  })
})
