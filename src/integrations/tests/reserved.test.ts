import { describe, expect, it } from 'vitest'
import { BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import { SCHEME } from '../../protocols/protocol.js'
import { IANA_PERMANENT_SCHEMES, IANA_PROVISIONAL_SCHEMES, LEFT_TO_INTEGRATIONS_SCHEMES, NEVER_EXTERNAL_SCHEMES, OWN_GRAMMAR_SCHEMES, REGISTERED_BY_ORIVON_SCHEMES, RESERVED_SCHEMES, SCHEMES_OF_BUILT_IN_ROWS } from '../../protocols/reserved-names.js'
import { RESERVED_NAMESPACES, isReservedCode, isReservedNamespace, isReservedScheme } from '../reserved.js'

describe('the reserved namespaces', () => {
  it('list the special-use names and the address suffix', () => {
    expect(RESERVED_NAMESPACES).toEqual(['.alt', '.arpa', '.corp', '.example', '.home', '.home.arpa', '.internal', '.intranet', '.invalid', '.lan', '.local', '.localdomain', '.localhost', '.mail', '.onion', '.orivon', '.private', '.test'])
  })

  it.each(['.localhost', '.local', '.test', '.example', '.invalid', '.arpa', '.internal', '.onion', '.alt', '.home.arpa', '.orivon'])('reserve %s', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.lan', '.localdomain', '.home', '.corp', '.mail', '.intranet', '.private'])('reserve %s, a name networks use inside and ICANN has not delegated', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.com', '.org', '.xyz', '.dev', '.app', '.io', '.net'])('reserve %s, a top-level domain ICANN delegates', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.bl', '.mf', '.eh', '.bq', '.zz', '.xx', '.qq', '.BL'])('reserve %s, a two-letter label, which ICANN keeps for a country code whether or not it is delegated yet', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.a1', '.a-', '.x', '.fixturens'])('leave %s, which is not a two-letter label, to the other checks', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
  })

  it.each(['.eth', '.sol', '.bonk', '.crypto', '.bit', '.fixturens'])('leave %s to a resolver', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
  })

  it.each(['', 'com', 'localhost', 'ipfs:', '.'])('do not read %j as a namespace', (text) => {
    expect(isReservedNamespace(text)).toBe(false)
  })
})

describe('the reserved codes', () => {
  it.each(['ETH_NET_0_1', 'IPFS_0_1', 'NAMES_0_1', 'WEB3_SCORE_0_1', 'ETH_NET_0_1_READONLY'])('reserve %s, which names no definer', (code) => {
    expect(isReservedCode(code)).toBe(true)
  })

  it.each(['QUOTE_0_1@bisq.eth', 'ETH_NET_0_1@evil.example'])('leave %s to the site it names', (code) => {
    expect(isReservedCode(code)).toBe(false)
  })

  it.each(['', 'eth_net_0_1', 'ETH_NET', 'ETH_NET_0_1@', 'ETH_NET_0_1@localhost'])('do not read %j as a code', (code) => {
    expect(isReservedCode(code)).toBe(false)
  })
})

describe('the reserved schemes', () => {
  it.each([...RESERVED_SCHEMES])('reserve %s, a scheme the browser already means something by', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(['orivon', 'orivons', 'orivon-app', 'orivonx'])('reserve %s, which starts with the name Orivon keeps for itself', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(['chrome', 'chrome-extension', 'chrome-search', 'chrome-anything', 'devtools', 'view-source'])('reserve %s, a scheme of Chromium', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(NEVER_EXTERNAL_SCHEMES)('reserve %s, which the external-link gate never hands out', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(OWN_GRAMMAR_SCHEMES)('reserve %s, a link scheme the browser reads with a grammar of its own', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(['sip', 'tel', 'sms', 'urn', 'geo', 'xmpp', 'mt', 'shttp', 'telnet', 'news', 'ldap', 'imap'])('reserve %s, which IANA lists as permanent', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it('reserves every scheme a built-in protocol serves, read from the descriptors and never from a list of its own', () => {
    const served = BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.schemes)
    expect(served.length).toBeGreaterThan(0)
    for (const scheme of served) expect(isReservedScheme(scheme), scheme).toBe(true)
    expect(served).toEqual(expect.arrayContaining(['ipfs', 'ipns', 'bzz', 'eth']))
  })

  it.each(['otpauth', 'steam', 'ethereum', 'spotify', 'sftp', 'ssh', 'git', 'irc'])('reserve %s, which IANA lists as provisional: an app on the computer already takes its links', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(['crx', 'orivon-file', 'orivon-shell'])('reserve %s, a scheme Orivon registers itself', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each([...LEFT_TO_INTEGRATIONS_SCHEMES, ...SCHEMES_OF_BUILT_IN_ROWS])('leave %s, which IANA lists as provisional, to an integration: its network is the reason integrations may serve a scheme', (scheme) => {
    expect(IANA_PROVISIONAL_SCHEMES.has(scheme)).toBe(true)
    expect(isReservedScheme(scheme)).toBe(false)
  })

  it.each(['web3', 'fixproto', 'pages', 'solana', 'mynet', 'ar', 'zeronet'])('leave %s to an integration: no list holds it, or the browser ships a row for it', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(false)
  })

  it('reads a scheme in any case, as a URL does, and no non-text value as a reserved scheme', () => {
    expect(isReservedScheme('HTTP')).toBe(true)
    expect(isReservedScheme('Orivon')).toBe(true)
    expect(isReservedScheme('Web3')).toBe(false)
    expect(isReservedScheme(undefined as unknown as string)).toBe(false)
    expect(isReservedScheme('')).toBe(false)
  })

  it('keeps IANA snapshots of lower-case names an address scheme could spell, the permanent ones apart from the provisional ones', () => {
    expect(IANA_PERMANENT_SCHEMES.size).toBeGreaterThan(80)
    expect(IANA_PROVISIONAL_SCHEMES.size).toBeGreaterThan(200)
    for (const scheme of [...IANA_PERMANENT_SCHEMES, ...IANA_PROVISIONAL_SCHEMES]) expect(SCHEME.test(scheme), scheme).toBe(true)
    for (const scheme of IANA_PROVISIONAL_SCHEMES) expect(IANA_PERMANENT_SCHEMES.has(scheme), scheme).toBe(false)
    for (const provisional of ['web3', 'ipfs', 'ipns', 'otpauth', 'git', 'ssh']) expect(IANA_PERMANENT_SCHEMES.has(provisional), provisional).toBe(false)
    for (const provisional of ['web3', 'ipfs', 'otpauth', 'git', 'ssh']) expect(IANA_PROVISIONAL_SCHEMES.has(provisional), provisional).toBe(true)
  })

  it('lists the schemes Orivon registers that no prefix covers', () => {
    expect(REGISTERED_BY_ORIVON_SCHEMES).toContain('crx')
  })
})
