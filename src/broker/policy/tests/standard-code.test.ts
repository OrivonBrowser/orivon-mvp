import { describe, expect, it } from 'vitest'
import {
  formatStandardCode,
  isOfficialCode,
  mayDefine,
  parseStandardCode,
  satisfiesCode
} from '../standard-code.js'

describe('parseStandardCode', () => {
  const ACCEPTED: ReadonlyArray<readonly [string, object]> = [
    ['BTC_0_1', { name: 'BTC', major: 0, minor: 1 }],
    ['NOSTR_0_1', { name: 'NOSTR', major: 0, minor: 1 }],
    ['TORRENT_3_1', { name: 'TORRENT', major: 3, minor: 1 }],
    ['BTC_NET_0_1', { name: 'BTC_NET', major: 0, minor: 1 }],
    ['BTC_NET_0_1_READONLY', { name: 'BTC_NET', major: 0, minor: 1, profile: 'READONLY' }],
    ['TRADE_0_1@bisq.eth', { name: 'TRADE', major: 0, minor: 1, definer: 'bisq.eth' }],
    ['DATA_GATHERING_0_1', { name: 'DATA_GATHERING', major: 0, minor: 1 }],
    ['SHA256_2_10_FAST2@example.com', { name: 'SHA256', major: 2, minor: 10, profile: 'FAST2', definer: 'example.com' }],
    ['BTC_999_999', { name: 'BTC', major: 999, minor: 999 }],
    ['X_0_0@a-b.c.xn--p1ai', { name: 'X', major: 0, minor: 0, definer: 'a-b.c.xn--p1ai' }]
  ]
  for (const [text, parsed] of ACCEPTED) {
    it(`accepts ${text}`, () => {
      expect(parseStandardCode(text)).toEqual(parsed)
    })
  }

  const REFUSED: readonly string[] = [
    '', 'BTC', 'BTC_0', 'BTC_1', 'ETH_01', 'Monero_V1', 'Nostr_V0_1', 'XMR_5_2a', 'XMR_5_2_', 'XMR_5__2',
    '_BTC_0_1', 'BTC_0_1_', 'BTC__0_1', '1BTC_0_1', 'BTC_00_1', 'BTC_0_01', 'BTC_1000_1', 'BTC_1_1000',
    'btc_0_1', 'BTC_0_1_read', 'BTC_0_1_A_B', 'BTC_0_1_1A', 'BTC_-1_1', 'BTC_0.5_1', 'BTC_0_1 ',
    ' BTC_0_1', 'BTC_0_1@', 'BTC_0_1@localhost', 'BTC_0_1@Bisq.eth', 'BTC_0_1@bisq.eth.', 'BTC_0_1@.eth',
    'BTC_0_1@bisq..eth', 'BTC_0_1@-a.eth', 'BTC_0_1@a-.eth', 'BTC_0_1@127.0.0.1', 'BTC_0_1@bisq.eth@x.eth',
    'BTC_0_1@bi sq.eth', 'BTC_0_1@bisq.eth/x', 'BTC_0_1@https://bisq.eth', 'BTC 0_1', 'B-C_0_1',
    `${'A'.repeat(100)}_0_1`, `BTC_0_1@${'a'.repeat(90)}.eth`
  ]
  for (const text of REFUSED) {
    it(`refuses ${JSON.stringify(text.length > 40 ? `${text.slice(0, 20)}...(${text.length})` : text)}`, () => {
      expect(parseStandardCode(text)).toBeNull()
    })
  }

  it('refuses a value that is not a string', () => {
    for (const value of [undefined, null, 5, {}, ['BTC_0_1']]) {
      expect(parseStandardCode(value as unknown as string)).toBeNull()
    }
  })

  it('accepts exactly 96 characters and refuses 97', () => {
    const exact = `${'A'.repeat(92)}_0_1`
    expect(exact).toHaveLength(96)
    expect(parseStandardCode(exact)).not.toBeNull()
    expect(parseStandardCode(`${'A'.repeat(93)}_0_1`)).toBeNull()
  })

  it('round-trips through formatStandardCode', () => {
    for (const [text] of ACCEPTED) {
      const parsed = parseStandardCode(text)
      expect(parsed).not.toBeNull()
      expect(formatStandardCode(parsed!)).toBe(text)
    }
  })
})

describe('isOfficialCode', () => {
  it('is true for a bare code, false for a code with a definer or a malformed one', () => {
    expect(isOfficialCode('BTC_0_1')).toBe(true)
    expect(isOfficialCode('BTC_NET_0_1_READONLY')).toBe(true)
    expect(isOfficialCode('TRADE_0_1@bisq.eth')).toBe(false)
    expect(isOfficialCode('ETH_01')).toBe(false)
  })
})

describe('satisfiesCode(provided, requested)', () => {
  const ROWS: ReadonlyArray<readonly [string, string, string, boolean]> = [
    ['same code', 'BTC_0_1', 'BTC_0_1', true],
    ['MAJOR 0 needs the same MINOR: higher', 'BTC_0_3', 'BTC_0_1', false],
    ['MAJOR 0 needs the same MINOR: lower', 'BTC_0_1', 'BTC_0_3', false],
    ['a higher MINOR serves a lower one', 'BTC_1_3', 'BTC_1_1', true],
    ['a lower MINOR does not serve a higher one', 'BTC_1_1', 'BTC_1_3', false],
    ['another MAJOR never serves', 'BTC_2_9', 'BTC_1_1', false],
    ['an older MAJOR never serves', 'BTC_1_1', 'BTC_2_1', false],
    ['another name', 'ETH_0_1', 'BTC_0_1', false],
    ['a longer name is another name', 'BTC_NET_0_1', 'BTC_0_1', false],
    ['a full code serves its profile', 'BTC_NET_0_1', 'BTC_NET_0_1_READONLY', true],
    ['a profile serves itself', 'BTC_NET_0_1_READONLY', 'BTC_NET_0_1_READONLY', true],
    ['a profile does not serve the full code', 'BTC_NET_0_1_READONLY', 'BTC_NET_0_1', false],
    ['a profile does not serve another profile', 'BTC_NET_0_1_READONLY', 'BTC_NET_0_1_MEMPOOL', false],
    ['a full code at a higher MINOR serves a profile at a lower one', 'BTC_NET_1_2', 'BTC_NET_1_1_READONLY', true],
    ['a full code at MAJOR 0 serves a profile at its MINOR only', 'BTC_NET_0_2', 'BTC_NET_0_1_READONLY', false],
    ['the same definer', 'TRADE_0_1@bisq.eth', 'TRADE_0_1@bisq.eth', true],
    ['another definer', 'TRADE_0_1@evil.eth', 'TRADE_0_1@bisq.eth', false],
    ['a bare provider for a definer request', 'TRADE_0_1', 'TRADE_0_1@bisq.eth', false],
    ['a definer provider for a bare request', 'TRADE_0_1@bisq.eth', 'TRADE_0_1', false],
    ['a malformed provided code', 'BTC_01', 'BTC_0_1', false],
    ['a malformed requested code', 'BTC_0_1', 'BTC_01', false]
  ]
  for (const [label, provided, requested, expected] of ROWS) {
    it(`${label}: ${provided} for ${requested} is ${String(expected)}`, () => {
      expect(satisfiesCode(provided, requested)).toBe(expected)
    })
  }
})

describe('mayDefine(code, installer)', () => {
  const OFFICIAL = { official: true }
  const THIRD_PARTY = { official: false }
  const ROWS: ReadonlyArray<readonly [string, string, { official: boolean, host?: string }, boolean]> = [
    ['a bare code from Orivon\'s registry', 'BTC_0_1', OFFICIAL, true],
    ['a bare code from a third party', 'BTC_0_1', THIRD_PARTY, false],
    ['a bare code from a third party at a host', 'BTC_0_1', { official: false, host: 'https://bisq.eth' }, false],
    ['a bare code naming a host-like installer', 'BTC_0_1', { official: false, host: 'https://btc.eth' }, false],
    ['@bisq.eth from https://bisq.eth', 'TRADE_0_1@bisq.eth', { official: false, host: 'https://bisq.eth' }, true],
    ['@bisq.eth from https://evil.eth', 'TRADE_0_1@bisq.eth', { official: false, host: 'https://evil.eth' }, false],
    ['@bisq.eth from ipfs://<cid>', 'TRADE_0_1@bisq.eth', { official: false, host: 'ipfs://bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }, false],
    ['@bisq.eth from http://bisq.eth', 'TRADE_0_1@bisq.eth', { official: false, host: 'http://bisq.eth' }, false],
    ['@bisq.eth from a subdomain of the definer', 'TRADE_0_1@bisq.eth', { official: false, host: 'https://app.bisq.eth' }, false],
    ['@bisq.eth from a host that ends the same', 'TRADE_0_1@bisq.eth', { official: false, host: 'https://notbisq.eth' }, false],
    ['@bisq.eth from the definer on another port', 'TRADE_0_1@bisq.eth', { official: false, host: 'https://bisq.eth:8443' }, false],
    ['@bisq.eth from an installer with no host', 'TRADE_0_1@bisq.eth', THIRD_PARTY, false],
    ['@bisq.eth from Orivon\'s registry with no host', 'TRADE_0_1@bisq.eth', OFFICIAL, false],
    ['@bisq.eth from an unparseable host', 'TRADE_0_1@bisq.eth', { official: false, host: 'bisq.eth' }, false],
    ['a DNS definer from its https origin', 'FEED_1_0@example.com', { official: false, host: 'https://example.com' }, true],
    ['a malformed code from Orivon\'s registry', 'BTC_01', OFFICIAL, false]
  ]
  for (const [label, code, installer, expected] of ROWS) {
    it(`${label} is ${expected ? 'allowed' : 'refused'}`, () => {
      expect(mayDefine(code, installer)).toBe(expected)
    })
  }
})

describe('answers that are kept', () => {
  it('gives the same answer again, which nobody can change', () => {
    const first = parseStandardCode('KEPT_1_2_READONLY@a.eth')
    expect(parseStandardCode('KEPT_1_2_READONLY@a.eth')).toBe(first)
    expect(Object.isFrozen(first)).toBe(true)
    expect(parseStandardCode('not a code')).toBeNull()
    expect(parseStandardCode('not a code')).toBeNull()
  })

  it('stays right past the number it keeps', () => {
    for (let i = 0; i < 5000; i++) expect(parseStandardCode(`MANY_1_${i % 1000}@d${i}.eth`)?.definer).toBe(`d${i}.eth`)
    expect(parseStandardCode('KEPT_1_2')).toEqual({ name: 'KEPT', major: 1, minor: 2 })
  })
})
