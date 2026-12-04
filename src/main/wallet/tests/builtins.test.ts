import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { BUILTIN_ROW_PROVIDERS } from '../../standards/builtin-providers/builtin-connection.js'
import { COIN_FILES } from '../../../standards/coins/index.js'
import { BTC_CRYPTO_ID, BTC_CRYPTO_NAME, CRYPTO_REQUIRES, builtinCryptoBy, ETH_CRYPTO_ID, ETH_CRYPTO_NAME, NIP06_LIST_ID, NOSTR_CRYPTO_ID, NOSTR_CRYPTO_NAME, WALLET_LISTS, addressListSource } from '../builtins.js'

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const env = { modules: OFFICIAL_MODULES }
const accountRows = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.type === 'account').map((entry) => entry.id)

describe('the built-in Cryptos and Address lists', () => {
  const rowsOf = (service: IntegrationsService, type: string, key: string) => service.entries().filter((entry) => entry.type === type && entry.key === key)

  it('lists one active Crypto for each code, named for the person, and each is bound to the provider that answers it', () => {
    const service = open(profile())
    service.seedBuiltIns(describeBuiltins(env))
    const cryptos = service.entries().filter((entry) => entry.type === 'crypto' && entry.builtIn && entry.key !== 'PASSWORD_0_1')
    expect(cryptos.map((entry) => [entry.id, entry.key, entry.name, entry.state])).toEqual([
      [ETH_CRYPTO_ID, 'ETH_0_1', 'Orivon Ethereum', 'on'],
      [BTC_CRYPTO_ID, 'BTC_0_1', 'Orivon Bitcoin', 'on'],
      [NOSTR_CRYPTO_ID, 'NOSTR_0_1', 'Orivon Nostr', 'on']
    ])
    expect(cryptos.map((entry) => BUILTIN_ROW_PROVIDERS[entry.id])).toEqual(['builtin-eth-wallet', 'builtin-btc-wallet', 'builtin-nostr-wallet'])
  })

  it('makes the MetaMask path, BIP-84 and NIP-06 the defaults, and starts the test networks off', () => {
    const service = open(profile())
    service.seedBuiltIns(describeBuiltins(env))
    const defaults = (key: string): string[] => rowsOf(service, 'address-list', key).filter((entry) => entry.isDefault === true).map((entry) => entry.id)
    expect(defaults('ETH_0_1')).toEqual(['builtin:eth-metamask'])
    expect(defaults('BTC_0_1')).toEqual(['builtin:btc-bip84'])
    expect(defaults('NOSTR_0_1')).toEqual([NIP06_LIST_ID])
    expect(rowsOf(service, 'address-list', 'BTC_0_1').map((entry) => [entry.id, entry.state])).toEqual([
      ['builtin:btc-bip84', 'on'], ['builtin:btc-bip86', 'on'], ['builtin:btc-bip84-testnet', 'off'], ['builtin:btc-bip86-testnet', 'off'], ['builtin:btc-bip84-regtest', 'off'], ['builtin:btc-bip86-regtest', 'off']
    ])
    expect(WALLET_LISTS.map((list) => list.id).sort()).toEqual(service.entries().filter((entry) => entry.type === 'address-list').map((entry) => entry.id).sort())
  })

  it('words each list by its path, with the index as i', () => {
    const words = Object.fromEntries(addressListSource().map((list) => [list.id, list.note]))
    expect(words['builtin:eth-metamask']).toBe("m/44'/60'/0'/0/i")
    expect(words['builtin:eth-ledger-live']).toBe("m/44'/60'/i'/0/0")
    expect(Object.values(words).every((note) => note !== undefined && !note.includes('{'))).toBe(true)
    expect(addressListSource()).toHaveLength(WALLET_LISTS.length)
  })

  it('stays registered in a private session, which holds no Account', () => {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    const session = open(userData, true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
    expect(session.entries().filter((entry) => entry.type === 'crypto' && entry.key.endsWith('_0_1') && entry.key !== 'PASSWORD_0_1').map((entry) => entry.id)).toEqual([ETH_CRYPTO_ID, BTC_CRYPTO_ID, NOSTR_CRYPTO_ID])
    expect(rowsOf(session, 'address-list', 'ETH_0_1')).toHaveLength(3)
    expect(rowsOf(session, 'address-list', 'NOSTR_0_1')).toHaveLength(1)
  })
})

describe('what the wallet asks of a Crypto, read from the coin files', () => {
  it('is each coin file\'s own `requires`, for every coin and for no other word', () => {
    expect(Object.keys(CRYPTO_REQUIRES).sort()).toEqual(COIN_FILES.map((file) => file.code).sort())
    for (const file of COIN_FILES) expect(CRYPTO_REQUIRES[file.code], file.code).toEqual(file.requires)
  })

  it('names the browser\'s Cryptos, by their rows, as the reader of a request the browser\'s own code read', () => {
    expect([ETH_CRYPTO_NAME, BTC_CRYPTO_NAME, NOSTR_CRYPTO_NAME]).toEqual(['Orivon Ethereum', 'Orivon Bitcoin', 'Orivon Nostr'])
    expect(builtinCryptoBy('ETH_0_1')).toEqual({ id: ETH_CRYPTO_ID, name: ETH_CRYPTO_NAME })
    expect(builtinCryptoBy('BTC_0_1')).toEqual({ id: BTC_CRYPTO_ID, name: BTC_CRYPTO_NAME })
    expect(() => builtinCryptoBy('XMR_0_1')).toThrow()
  })
})
