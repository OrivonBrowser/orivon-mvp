import { describe, expect, it } from 'vitest'
import type { AccountDescriptor, AccountIntegration } from '../../../contracts/index.js'
import { accountKeyWords, listPathWords } from '../account-words.js'

const descriptor = (held: AccountDescriptor['key']['held'], transport?: AccountDescriptor['key']['transport']): AccountDescriptor => ({
  algorithm: { mode: 'asymmetric', scheme: 'secp256k1', capabilities: ['sign'] },
  key: { keyList: ["m/44'/60'/0'/0/{0-*}"], held, ...(transport === undefined ? {} : { transport }) },
  context: { maxPayloadSize: 1024 }
})

const account = (...descriptors: AccountDescriptor[]): AccountIntegration => ({ type: 'account', id: 'ledger', name: 'Ledger', descriptors })

describe('accountKeyWords', () => {
  it('says where the keys of each descriptor live', () => {
    expect(accountKeyWords(account(descriptor('here')))).toBe('Keys on this computer')
    expect(accountKeyWords(account(descriptor('device')))).toBe('Hardware device')
    expect(accountKeyWords(account(descriptor('elsewhere', 'ETH_NET_0_1_READONLY')))).toBe('Keys held elsewhere')
  })

  it('names each place once, in the order the descriptors list them', () => {
    expect(accountKeyWords(account(descriptor('device'), descriptor('here'), descriptor('device')))).toBe('Hardware device, Keys on this computer')
  })

  it('has nothing to say of a declaration that is no Account or lists no descriptor', () => {
    expect(accountKeyWords(undefined)).toBeUndefined()
    expect(accountKeyWords({ type: 'crypto', id: 'c', name: 'C', codes: ['XMR_0_1'] })).toBeUndefined()
    expect(accountKeyWords(account())).toBeUndefined()
  })
})

describe('listPathWords', () => {
  const pinned = (pin: string) => () => ({ listPins: { ETH_0_1: pin } })
  const list = { type: 'address-list', key: 'ETH_0_1', builtIn: false } as const

  it('reads the path an install pinned with the index as i', () => {
    expect(listPathWords(list, pinned(JSON.stringify(['derivation', "m/44'/60'/{i}'/0/0", null])))).toBe("m/44'/60'/i'/0/0")
    expect(listPathWords(list, pinned(JSON.stringify(['derivation', "m/84'/0'/0'/0/{i}", 'p2wpkh'])))).toBe("m/84'/0'/0'/0/i")
  })

  it('has nothing to say of a row that is no installed Address list, one that shows addresses only, or one with no pin', () => {
    const pin = pinned(JSON.stringify(['derivation', "m/44'/60'/0'/0/{i}", null]))
    expect(listPathWords({ ...list, type: 'crypto' }, pin)).toBeUndefined()
    expect(listPathWords({ ...list, builtIn: true }, pin)).toBeUndefined()
    expect(listPathWords(list, pinned(JSON.stringify(['fixed'])))).toBeUndefined()
    expect(listPathWords(list, () => undefined)).toBeUndefined()
    expect(listPathWords({ ...list, key: 'BTC_0_1' }, pin)).toBeUndefined()
  })
})
