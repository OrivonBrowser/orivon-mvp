import { describe, expect, it } from 'vitest'
import { callerKeyFromSenderFrame, isReservedPrincipalKey } from '../origin.js'
import { INTERNAL_PRINCIPALS, TEST_HOST_MARK, extensionPrincipal, hostPrincipal, integrationPrincipal, isInternalPrincipal, isPersistableKey, parsePrincipal, parseTestPrincipal, principalKey, principalKind, siteOriginOf, testPrincipal } from '../principal.js'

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
    expect([...INTERNAL_PRINCIPALS]).toEqual(['internal:browser', 'internal:verifier', 'internal:passwords', 'internal:wallet', 'internal:payments'])
    for (const principal of INTERNAL_PRINCIPALS) expect(principalKind(principal)).toBe('internal')
  })

  it('recognises exactly the listed ones', () => {
    expect(isInternalPrincipal('internal:browser')).toBe(true)
    expect(isInternalPrincipal('internal:verifier')).toBe(true)
    expect(isInternalPrincipal('internal:passwords')).toBe(true)
    expect(isInternalPrincipal('internal:wallet')).toBe(true)
    expect(isInternalPrincipal('internal:payments')).toBe(true)
    // A name on no list, however it is cased or padded, is a reserved key and no internal caller.
    expect(isInternalPrincipal('internal:ethfs')).toBe(false)
    expect(isInternalPrincipal('internal:ethfs ')).toBe(false)
    expect(isInternalPrincipal('internal:EthFS')).toBe(false)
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

  it.each(['internal:passwords', 'internal:wallet', 'internal:payments', 'internal:ethfs'])('never speaks for %s from a sender frame, a payload or an integration door', (key) => {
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

describe('principalKey', () => {
  it('answers an integration principal as itself', () => {
    expect(principalKey('integration:https://bisq.eth#node')).toBe('integration:https://bisq.eth#node')
    expect(principalKey('integration:file:///home/me/page.html#node')).toBe('integration:file:///home/me/page.html#node')
  })

  it('answers a site as its isolation key, one key for every spelling of one origin', () => {
    expect(principalKey('https://bisq.eth')).toBe('https://bisq.eth')
    expect(principalKey('https://bisq.eth:443/path?x=1')).toBe('https://bisq.eth')
    expect(principalKey('https://BISQ.eth.')).toBe('https://bisq.eth')
    expect(principalKey('file:///home/me/page.html')).toBe('file:///home/me/page.html')
  })

  it('answers null for an extension, an internal caller and a string that only looks like a principal', () => {
    const refused = [
      'chrome-extension://abcdefghijklmnopabcdefghijklmnop', ...INTERNAL_PRINCIPALS, 'internal:', 'bisq.eth', 'ipfs://bafy',
      'integration:https://bisq.eth', 'integration:https://bisq.eth/#node', 'integration:https://bisq.eth:443#node', 'integration:https://bisq.eth#Node',
      'integration:integration:https://a.eth#b#c', 'integration:internal:wallet#a', 'integration:chrome-extension://abcdefghijklmnopabcdefghijklmnop#a',
      ' integration:https://bisq.eth#node', 'Integration:https://bisq.eth#node', ''
    ]
    for (const text of refused) expect(principalKey(text), text).toBeNull()
    expect(principalKey(5 as unknown as string)).toBeNull()
    expect(principalKey(undefined as unknown as string)).toBeNull()
  })

  it('gives two principals of one origin, and a principal and its offering site, three different keys', () => {
    const keys = [principalKey('https://x.example'), principalKey('integration:https://x.example#a'), principalKey('integration:https://x.example#b')]
    expect(new Set(keys).size).toBe(3)
  })
})

describe('isPersistableKey', () => {
  it('follows T13c for a site', () => {
    expect(isPersistableKey('https://bisq.eth')).toBe(true)
    expect(isPersistableKey('file:///home/me/page.html')).toBe(true)
    for (const key of ['http://bisq.eth', 'https://localhost:3000', 'https://app.localhost', 'https://127.0.0.1', 'https://[::1]']) expect(isPersistableKey(key), key).toBe(false)
  })

  it('follows the origin that offers an integration', () => {
    expect(isPersistableKey('integration:https://bisq.eth#node')).toBe(true)
    expect(isPersistableKey('integration:file:///home/me/page.html#node')).toBe(true)
    for (const key of ['integration:http://bisq.eth#node', 'integration:https://localhost:3000#node', 'integration:https://app.localhost#node', 'integration:https://127.0.0.1#node']) expect(isPersistableKey(key), key).toBe(false)
  })

  it('is false for an extension, an internal caller and a malformed principal', () => {
    for (const key of ['chrome-extension://abcdefghijklmnopabcdefghijklmnop', 'internal:wallet', 'integration:https://bisq.eth', 'integration:#node', '']) expect(isPersistableKey(key), key).toBe(false)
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

describe('the principal of the host that tests an update', () => {
  const ORIGIN = 'https://offer.example'
  const LONG = 'a'.repeat(64)

  it('is the principal of the declaration and the mark, which is spelled with a character no declaration id holds', () => {
    expect(TEST_HOST_MARK).toBe('~test')
    expect(testPrincipal(ORIGIN, 'node')).toBe('integration:https://offer.example#node~test')
    expect(parseTestPrincipal(testPrincipal(ORIGIN, 'node') ?? '')).toEqual({ origin: ORIGIN, declarationId: 'node' })
    expect(integrationPrincipal(ORIGIN, `node${TEST_HOST_MARK}`)).toBeNull()
  })

  it('is not an integration, a site or any principal parsePrincipal knows, and holds no key, so no ledger, table or door can hold it', () => {
    for (const id of ['node', 'a.b_c-1', LONG]) {
      const own = testPrincipal(ORIGIN, id) ?? ''
      expect(own, id).not.toBe('')
      expect(parsePrincipal(own), id).toBeNull()
      expect(principalKind(own), id).toBeNull()
      expect(principalKey(own), id).toBeNull()
      expect(isPersistableKey(own), id).toBe(false)
      expect(siteOriginOf(own), id).toBeNull()
      expect(isInternalPrincipal(own), id).toBe(false)
    }
  })

  it('is never what a frame is taken for: a frame that spells it has no caller key, as one that spells an installed integration has none', () => {
    const spelled = testPrincipal(ORIGIN, 'node') ?? ''
    expect(isReservedPrincipalKey(spelled)).toBe(true)
    expect(callerKeyFromSenderFrame({ url: spelled, origin: spelled } as never)).toBeNull()
  })

  it('cannot be declared: no spelling of the mark after an id makes an integration principal, and an id that holds the old suffix is a different principal', () => {
    for (const id of ['node~test', 'node~TEST', 'node~', '~test', 'node~test~test', 'node ~test', 'node-test~test']) {
      expect(integrationPrincipal(ORIGIN, id), id).toBeNull()
      expect(parsePrincipal(`integration:${ORIGIN}#${id}`), id).toBeNull()
    }
    const declared = integrationPrincipal(ORIGIN, 'node.under-test')
    expect(declared).not.toBeNull()
    expect(declared).not.toBe(testPrincipal(ORIGIN, 'node'))
    expect(parseTestPrincipal(declared ?? '')).toBeNull()
    expect(parseTestPrincipal(testPrincipal(ORIGIN, 'node.under-test') ?? '')).toEqual({ origin: ORIGIN, declarationId: 'node.under-test' })
    expect(testPrincipal(ORIGIN, 'node.under-test')).not.toBe(testPrincipal(ORIGIN, 'node'))
  })

  it('keeps the whole id: two ids never share a test principal, however long, and one is never the principal of an installed integration', () => {
    const first = `${'a'.repeat(53)}${'b'.repeat(11)}`
    const second = `${'a'.repeat(53)}${'c'.repeat(11)}`
    expect(first).toHaveLength(64)
    expect(second).toHaveLength(64)
    const tests = [first, second, LONG, 'a'.repeat(63)].map((id) => testPrincipal(ORIGIN, id))
    expect(tests.every((own) => own !== null)).toBe(true)
    expect(new Set(tests).size).toBe(4)
    for (const own of tests) {
      expect([first, second, LONG, 'a'.repeat(63)].map((id) => integrationPrincipal(ORIGIN, id))).not.toContain(own)
    }
    expect(testPrincipal(ORIGIN, 'node')).not.toBe(testPrincipal('https://other.example', 'node'))
  })

  it('is built only from a valid origin and id, and read back only exactly as built', () => {
    for (const [origin, id] of [['not an origin', 'node'], [`${ORIGIN}/`, 'node'], [`${ORIGIN}#x`, 'node'], [ORIGIN, ''], [ORIGIN, 'Node'], [ORIGIN, 'a'.repeat(65)], [ORIGIN, 'node#x']] as const) {
      expect(testPrincipal(origin, id), `${origin} ${id}`).toBeNull()
    }
    expect(testPrincipal(5 as unknown as string, 'node')).toBeNull()
    for (const text of [
      '', 'https://offer.example', 'integration:https://offer.example#node', 'integration:https://offer.example#node~test~test', 'integration:https://offer.example#node~test ', 'integration:https://offer.example#node~TEST',
      'integration:https://offer.example#~test', 'integration:https://offer.example~test', 'integration:https://offer.example/#node~test', 'integration:https://offer.example:443#node~test', 'integration:https://offer.example#Node~test',
      'internal:wallet~test', 'chrome-extension://abcdefghijklmnopabcdefghijklmnop~test', 'integration:integration:https://a.eth#b~test#c~test', `integration:https://offer.example#${LONG}x~test`
    ]) {
      expect(parseTestPrincipal(text), text).toBeNull()
    }
    expect(parseTestPrincipal(5 as unknown as string)).toBeNull()
  })

  it('names a host by an id: a declaration\'s own, or the declaration\'s and the mark, and nothing else', () => {
    expect(hostPrincipal(ORIGIN, 'node')).toBe(integrationPrincipal(ORIGIN, 'node'))
    expect(hostPrincipal(ORIGIN, `node${TEST_HOST_MARK}`)).toBe(testPrincipal(ORIGIN, 'node'))
    expect(hostPrincipal(ORIGIN, `${LONG}${TEST_HOST_MARK}`)).toBe(testPrincipal(ORIGIN, LONG))
    for (const id of [TEST_HOST_MARK, `node${TEST_HOST_MARK}${TEST_HOST_MARK}`, 'node~', 'Node~test', '']) expect(hostPrincipal(ORIGIN, id), id).toBeNull()
    expect(hostPrincipal('not an origin', `node${TEST_HOST_MARK}`)).toBeNull()
    expect(hostPrincipal(ORIGIN, undefined as unknown as string)).toBeNull()
  })
})
