import { afterEach, describe, expect, it, vi } from 'vitest'
import { parse } from 'tldts'
import { BUILTIN_PROTOCOLS } from '../../protocols/builtin.js'
import { IPFS } from '../../packages/ipfs/reader/tests/ipfs-protocol.test-helpers.js'
import { SWARM } from '../../packages/swarm/reader/tests/swarm-protocol.test-helpers.js'
import { ISO_3166_CODES } from '../../protocols/iso-3166-codes.js'
import { SCHEME } from '../../protocols/protocol.js'
import { IANA_PERMANENT_SCHEMES, NEVER_EXTERNAL_SCHEMES, OWN_GRAMMAR_SCHEMES, REGISTERED_BY_ORIVON_SCHEMES, RESERVED_SCHEMES, isFixedReservedScheme } from '../../protocols/reserved-names.js'
import { RESERVED_NAMESPACES, isEngineFirstNamespace, isReservedCode, isReservedNamespace, isReservedScheme } from '../reserved.js'

describe('the reserved namespaces', () => {
  it('list the special-use names and the address suffix', () => {
    expect(RESERVED_NAMESPACES).toEqual(['.alt', '.arpa', '.corp', '.example', '.home', '.home.arpa', '.internal', '.intranet', '.invalid', '.lan', '.local', '.localdomain', '.localhost', '.mail', '.orivon', '.private', '.test'])
  })

  it.each(['.localhost', '.local', '.test', '.example', '.invalid', '.arpa', '.internal', '.alt', '.home.arpa', '.orivon'])('reserve %s', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.lan', '.localdomain', '.home', '.corp', '.mail', '.intranet', '.private'])('reserve %s, a name networks use inside and ICANN has not delegated', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.com', '.org', '.xyz', '.dev', '.app', '.net'])('leave %s, a top-level domain ICANN delegates, to a resolver: it is installed below the engine row', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
    expect(isEngineFirstNamespace(namespace)).toBe(true)
  })

  it.each(['.uk', '.eu', '.bl', '.mf', '.eh', '.bq', '.aa', '.qm', '.qz', '.xk', '.xa', '.zz', '.BL', '.Uk'])('reserve %s, a two-letter label ISO 3166-1 assigns or reserves, whether or not ICANN delegates it yet', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.ox', '.OX', '.zy', '.vx', '.ww'])('leave %s, a two-letter label no country has, to a resolver', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
  })

  it('reserves a two-letter label exactly when the list of ISO 3166-1 codes holds it, whether or not ICANN delegates it', () => {
    for (let first = 97; first <= 122; first += 1) {
      for (let second = 97; second <= 122; second += 1) {
        const label = String.fromCharCode(first, second)
        expect(isReservedNamespace(`.${label}`), label).toBe(ISO_3166_CODES.has(label))
        expect(isEngineFirstNamespace(`.${label}`), label).toBe(parse(`x.${label}`).isIcann === true)
      }
    }
  })

  it.each(['.eth', '.sol', '.bonk', '.crypto', '.bit', '.fixturens'])('leave %s to a resolver', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
  })

  it.each(['', 'com', 'localhost', 'ipfs:', '.'])('do not read %j as a namespace', (text) => {
    expect(isReservedNamespace(text)).toBe(false)
    expect(isEngineFirstNamespace(text)).toBe(false)
  })
})

describe('the namespaces the internet\'s DNS answers', () => {
  it.each(['*', '.com', '.org', '.dev', '.io', '.COM'])('include %s', (namespace) => {
    expect(isEngineFirstNamespace(namespace)).toBe(true)
  })

  it.each(['.eth', '.orv', '.ox', '.sol', '.bonk', '.localhost'])('leave out %s, a name no delegated domain uses', (namespace) => {
    expect(isEngineFirstNamespace(namespace)).toBe(false)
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

  it.each(['orvint', 'orvints', 'orvint-gui', 'orvintx', 'ORVINT'])('reserve %s, which is or starts with the scheme a page links into a package GUI by', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
    expect(isFixedReservedScheme(scheme)).toBe(true)
  })

  it.each(['orvin', 'orv', 'orint', 'xorvint'])('leave %s, which only resembles it, to an integration', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(false)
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

  describe('the schemes of the built-in protocol descriptors', () => {
    afterEach(() => {
      vi.doUnmock('../../protocols/builtin.js')
      vi.resetModules()
    })

    it('are all reserved, read from the descriptors and never from a list of its own', async () => {
      vi.resetModules()
      vi.doMock('../../protocols/builtin.js', () => ({ BUILTIN_PROTOCOLS: [IPFS, SWARM] }))
      const { BUILTIN_PROTOCOLS: held } = await import('../../protocols/builtin.js')
      const { isReservedScheme: reserves } = await import('../reserved.js')
      const served = held.flatMap((protocol) => protocol.schemes)
      expect(served.length).toBeGreaterThan(0)
      for (const scheme of served) expect(reserves(scheme), scheme).toBe(true)
      expect(served).toEqual(expect.arrayContaining(['ipfs', 'ipns', 'bzz']))
    })

    it('are none in the shipped table, so ipfs, ipns and bzz are no reserved scheme: the packages claim them', () => {
      expect(BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.schemes)).toEqual([])
      for (const scheme of ['ipfs', 'ipns', 'bzz']) expect(isReservedScheme(scheme), scheme).toBe(false)
    })
  })

  it('leaves eth to the package that serves eth://: no built-in protocol descriptor serves it, so no reserved list names it', () => {
    expect(BUILTIN_PROTOCOLS.flatMap((protocol) => protocol.schemes)).not.toContain('eth')
    expect(isReservedScheme('eth')).toBe(false)
  })

  it.each(['hyper', 'dat', 'ssb', 'dweb', 'lbry', 'ens', 'matrix', 'otpauth', 'ar', 'web3', 'steam', 'ethereum', 'spotify', 'sftp', 'ssh', 'git', 'irc'])('leave %s, which IANA lists as provisional or not at all, to an integration: what protects the links an app opens is the question asked before a row takes them', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(false)
  })

  it.each(['crx', 'orivon-file', 'orivon-shell'])('reserve %s, a scheme Orivon registers itself', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(true)
  })

  it.each(['web3', 'fixproto', 'pages', 'solana', 'mynet', 'ar', 'zeronet'])('leave %s to an integration', (scheme) => {
    expect(isReservedScheme(scheme)).toBe(false)
  })

  it('reads a scheme in any case, as a URL does, and no non-text value as a reserved scheme', () => {
    expect(isReservedScheme('HTTP')).toBe(true)
    expect(isReservedScheme('Orivon')).toBe(true)
    expect(isReservedScheme('Web3')).toBe(false)
    expect(isReservedScheme(undefined as unknown as string)).toBe(false)
    expect(isReservedScheme('')).toBe(false)
  })

  it('keeps a snapshot of the schemes IANA lists as permanent, as lower-case names an address scheme could spell, and none of the provisional ones', () => {
    expect(IANA_PERMANENT_SCHEMES.size).toBeGreaterThan(80)
    for (const scheme of IANA_PERMANENT_SCHEMES) expect(SCHEME.test(scheme), scheme).toBe(true)
    for (const provisional of ['web3', 'ipfs', 'ipns', 'otpauth', 'git', 'ssh']) expect(IANA_PERMANENT_SCHEMES.has(provisional), provisional).toBe(false)
  })

  it('lists the schemes Orivon registers that no prefix covers', () => {
    expect(REGISTERED_BY_ORIVON_SCHEMES).toContain('crx')
  })
})
