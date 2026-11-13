import { describe, expect, it } from 'vitest'
import { parse } from 'tldts'
import { ISO_3166_CODES } from '../../protocols/iso-3166-codes.js'
import { RESERVED_NAMESPACES, isEngineFirstNamespace, isReservedCode, isReservedNamespace } from '../reserved.js'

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

  it.each(['.com', '.org', '.xyz', '.dev', '.app', '.net'])('leave %s, a top-level domain ICANN delegates, to a resolver: it is installed below the engine row', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(false)
    expect(isEngineFirstNamespace(namespace)).toBe(true)
  })

  it.each(['.uk', '.eu', '.bl', '.mf', '.eh', '.bq', '.aa', '.qm', '.qz', '.xk', '.xa', '.zz', '.BL', '.Uk'])('reserve %s, a two-letter label ISO 3166-1 assigns or reserves, whether or not ICANN delegates it yet', (namespace) => {
    expect(isReservedNamespace(namespace)).toBe(true)
  })

  it.each(['.og', '.OG', '.zy', '.vx', '.ww'])('leave %s, a two-letter label no country has, to a resolver', (namespace) => {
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

  it.each(['.eth', '.orv', '.og', '.sol', '.bonk', '.localhost'])('leave out %s, a name no delegated domain uses', (namespace) => {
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
