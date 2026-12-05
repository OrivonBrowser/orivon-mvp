import { describe, expect, it } from 'vitest'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { BUILTIN_ROW_PROVIDERS } from '../../standards/builtin-providers/builtin-connection.js'
import { COIN_FILES } from '../../../standards/coins/index.js'
import { BTC_CRYPTO_ID, BTC_CRYPTO_NAME, CRYPTO_REQUIRES, builtinCryptoBy, NOSTR_CRYPTO_ID, NOSTR_CRYPTO_NAME } from '../builtins.js'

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
      [BTC_CRYPTO_ID, 'BTC_0_1', 'Orivon Bitcoin', 'on'],
      [NOSTR_CRYPTO_ID, 'NOSTR_0_1', 'Orivon Nostr', 'on']
    ])
    expect(cryptos.map((entry) => BUILTIN_ROW_PROVIDERS[entry.id])).toEqual(['builtin-btc-wallet', 'builtin-nostr-wallet'])
  })

  it('lists no Address list: the lists of the build are installed rows of a package', () => {
    const service = open(profile())
    service.seedBuiltIns(describeBuiltins(env))
    expect(service.entries().filter((entry) => entry.type === 'address-list')).toEqual([])
  })

  it('stays registered in a private session, which holds no Account', () => {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    const session = open(userData, true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
    expect(session.entries().filter((entry) => entry.type === 'crypto' && entry.key.endsWith('_0_1') && entry.key !== 'PASSWORD_0_1').map((entry) => entry.id)).toEqual([BTC_CRYPTO_ID, NOSTR_CRYPTO_ID])
    expect(rowsOf(session, 'address-list', 'ETH_0_1')).toEqual([])
  })
})

describe('what the wallet asks of a Crypto, read from the coin files', () => {
  it('is each coin file\'s own `requires`, for every coin and for no other word', () => {
    expect(Object.keys(CRYPTO_REQUIRES).sort()).toEqual(COIN_FILES.map((file) => file.code).sort())
    for (const file of COIN_FILES) expect(CRYPTO_REQUIRES[file.code], file.code).toEqual(file.requires)
  })

  it('names the browser\'s Cryptos, by their rows, as the reader of a request the browser\'s own code read', () => {
    expect([BTC_CRYPTO_NAME, NOSTR_CRYPTO_NAME]).toEqual(['Orivon Bitcoin', 'Orivon Nostr'])
    expect(() => builtinCryptoBy('ETH_0_1')).toThrow()
    expect(builtinCryptoBy('BTC_0_1')).toEqual({ id: BTC_CRYPTO_ID, name: BTC_CRYPTO_NAME })
    expect(() => builtinCryptoBy('XMR_0_1')).toThrow()
  })
})
