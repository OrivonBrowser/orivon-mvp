import { describe, expect, it } from 'vitest'
import type { AccountDescriptor } from '../descriptor.js'
import { descriptorProblem, isNetworkCode, offersCipher } from '../descriptor.js'
import { descriptorServes } from '../compatibility.js'
import { BTC_REQUIRES, ECDSA, ETH_REQUIRES, MNEMONIC, NOSTR_REQUIRES, SCHNORR, VAULT, descriptor } from './fixtures.js'

const withKey = (key: Partial<AccountDescriptor['key']>): AccountDescriptor => ({ ...descriptor(ECDSA, ['m/{*}']), key: { keyList: ['m/{*}'], held: 'here', ...key } })

describe('descriptorProblem', () => {
  it('accepts a key held here, on a device, or elsewhere through a network code', () => {
    expect(descriptorProblem(withKey({}))).toBeNull()
    expect(descriptorProblem(withKey({ held: 'device' }))).toBeNull()
    expect(descriptorProblem(withKey({ held: 'elsewhere', transport: 'NOSTR_NET_0_1' }))).toBeNull()
    expect(descriptorProblem(withKey({ held: 'elsewhere', transport: 'CUSTODY_NET_0_1@custody.example' }))).toBeNull()
    expect(descriptorProblem(withKey({ held: 'elsewhere', transport: 'BTC_NET_0_1_READONLY' }))).toBeNull()
  })

  it('takes a transport only with a key held elsewhere', () => {
    expect(descriptorProblem(withKey({ held: 'here', transport: 'NOSTR_NET_0_1' }))).toBe('transport-without-elsewhere')
    expect(descriptorProblem(withKey({ held: 'device', transport: 'NOSTR_NET_0_1' }))).toBe('transport-without-elsewhere')
    expect(descriptorProblem(withKey({ held: 'elsewhere' }))).toBe('elsewhere-without-transport')
  })

  it.each(['ETH_0_1', 'IPFS_0_1', 'BTC_PRICE_0_1', 'NET_0_1', 'nostr_net_0_1', 'NOSTR_NET', '', 'NOSTR_NET_0_1@', 'NOSTR_NETWORK_0_1'])('refuses %j as the one transport', (transport) => {
    expect(descriptorProblem(withKey({ held: 'elsewhere', transport }))).toBe('transport-not-network')
  })

  it('refuses a word that is not short, a holder that is not one, a key list that is not well-formed and a size out of range', () => {
    expect(descriptorProblem({ ...withKey({}), algorithm: { mode: '', scheme: ECDSA, capabilities: [] } })).toBe('bad-algorithm')
    expect(descriptorProblem({ ...withKey({}), algorithm: { mode: 'asymmetric', scheme: 'a b', capabilities: [] } })).toBe('bad-algorithm')
    expect(descriptorProblem({ ...withKey({}), algorithm: { mode: 'asymmetric', scheme: ECDSA, capabilities: ['sign', ''] } })).toBe('bad-algorithm')
    expect(descriptorProblem({ ...withKey({}), algorithm: { mode: 'asymmetric', scheme: ECDSA, capabilities: Array.from({ length: 33 }, (_, at) => `c${String(at)}`) } })).toBe('bad-algorithm')
    expect(descriptorProblem(withKey({ held: 'cloud' as 'here' }))).toBe('bad-holder')
    expect(descriptorProblem(withKey({ keyList: ['m/{*}/0'] }))).toBe('bad-key-list')
    expect(descriptorProblem(withKey({ keyList: ['m/44\'/60\'/0\'/0/{5-3}'] }))).toBe('bad-key-list')
    expect(descriptorProblem(withKey({ keyList: Array.from({ length: 33 }, () => 'm/{*}') }))).toBe('bad-key-list')
    for (const size of [0, -1, 1.5, Number.NaN, 2 ** 30 + 1]) {
      expect(descriptorProblem({ ...withKey({}), context: { maxPayloadSize: size } })).toBe('bad-payload-size')
    }
  })

  it('accepts a key list that is empty, which is the vault\'s', () => {
    expect(VAULT.map(descriptorProblem)).toEqual([null])
  })
})

describe('isNetworkCode', () => {
  it('reads the NET segment of the name, not any occurrence of the letters', () => {
    expect(isNetworkCode('ETH_NET_0_1')).toBe(true)
    expect(isNetworkCode('ETH_NET_0_1_READONLY')).toBe(true)
    expect(isNetworkCode('ETH_0_1')).toBe(false)
    expect(isNetworkCode('NETWORK_0_1')).toBe(false)
    expect(isNetworkCode('NET_ETH_0_1')).toBe(false)
    expect(isNetworkCode('not a code')).toBe(false)
  })
})

describe('offersCipher', () => {
  it('is true only for a descriptor that lists nip44-v2', () => {
    expect(MNEMONIC.map(offersCipher)).toEqual([false, true])
    expect(offersCipher(descriptor(SCHNORR, ['m/{*}'], {}, ['sign']))).toBe(false)
    expect(offersCipher(descriptor(SCHNORR, ['m/{*}'], {}, ['nip44-v2-extra']))).toBe(false)
  })
})

describe('descriptorServes', () => {
  it('serves each built-in Crypto from the matching descriptor of the mnemonic Account', () => {
    const [ecdsa, schnorr] = MNEMONIC as [AccountDescriptor, AccountDescriptor]
    expect(descriptorServes(ecdsa, ETH_REQUIRES)).toBeNull()
    expect(descriptorServes(ecdsa, BTC_REQUIRES)).toBeNull()
    expect(descriptorServes(schnorr, NOSTR_REQUIRES)).toBeNull()
    expect(descriptorServes(ecdsa, NOSTR_REQUIRES)).toBe('scheme')
    expect(descriptorServes(schnorr, ETH_REQUIRES)).toBe('scheme')
  })

  it('does not serve a Crypto whose subtree the key list never reaches', () => {
    expect(descriptorServes(descriptor(ECDSA, ['m/84\'/{*}']), ETH_REQUIRES)).toBe('no-key-path')
    expect(descriptorServes(descriptor(ECDSA, ['m/44\'/60\'/{0-*}\'/0/0']), ETH_REQUIRES)).toBeNull()
  })

  it('names a capability the descriptor lacks', () => {
    expect(descriptorServes(descriptor(SCHNORR, ['m/{*}'], {}, ['sign']), NOSTR_REQUIRES)).toBe('capability')
  })

  it('refuses a descriptor that is itself not well-formed before reading anything else', () => {
    expect(descriptorServes(withKey({ held: 'elsewhere' }), ETH_REQUIRES)).toBe('invalid-descriptor')
  })
})
