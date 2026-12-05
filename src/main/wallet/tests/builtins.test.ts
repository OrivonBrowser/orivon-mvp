import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { add, setState } from '../../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { profile } from '../../integrations/tests/support.js'
import { GNOSIS_LIGHT_CLIENT_ID } from '../../integrations/builtins/network-nodes.js'
import { BUILTIN_ROW_PROVIDERS } from '../../standards/builtin-providers/builtin-connection.js'
import { COIN_FILES } from '../../../standards/coins/index.js'
import { BTC_CRYPTO_ID, BTC_CRYPTO_NAME, CRYPTO_REQUIRES, builtinCryptoBy, ETH_CRYPTO_ID, ETH_CRYPTO_NAME, MNEMONIC_ACCOUNT_ID, MNEMONIC_ACCOUNT_NAME, NIP06_LIST_ID, NOSTR_CRYPTO_ID, NOSTR_CRYPTO_NAME, WALLET_LISTS, accountSource, addressListSource } from '../builtins.js'

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const env = { modules: OFFICIAL_MODULES }
const accountRows = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.type === 'account').map((entry) => entry.id)

describe('the built-in Account row', () => {
  it('is one valid row of the Account type, named for the person, listed once among what the build ships', () => {
    const rows = accountSource()
    expect(rows).toEqual([{ builtIn: true, id: 'builtin:orivon-mnemonic', type: 'account', key: 'account', name: 'Main account (this computer)', note: 'Recovery phrase on this computer', installedAt: 0 }])
    expect(MNEMONIC_ACCOUNT_ID).toBe('builtin:orivon-mnemonic')
    expect(MNEMONIC_ACCOUNT_NAME).toBe('Main account (this computer)')
    expect(add([], rows[0] as (typeof rows)[number]).ok).toBe(true)
    expect(describeBuiltins(env).filter((row) => row.id === MNEMONIC_ACCOUNT_ID)).toHaveLength(1)
  })

  it('is on in a normal session, and seeding again changes nothing', () => {
    const service = open(profile())
    service.seedBuiltIns(describeBuiltins(env))
    const row = service.entries().find((entry) => entry.id === MNEMONIC_ACCOUNT_ID)
    expect(row).toMatchObject({ builtIn: true, type: 'account', state: 'on', name: MNEMONIC_ACCOUNT_NAME })
    expect(row?.privateWindows).toBeUndefined()
    const before = JSON.stringify(service.entries())
    service.seedBuiltIns(describeBuiltins(env))
    expect(JSON.stringify(service.entries())).toBe(before)
  })
})

describe('a private session', () => {
  /** A profile that has been through a start and a change, so `builtins.json` lists every built-in, the Account among them. */
  function listed (): string {
    const userData = profile()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    expect(normal.change((entries) => setState(entries, { id: GNOSIS_LIGHT_CLIENT_ID, key: 'GNOSIS_NET_0_1_READONLY' }, 'off')).ok).toBe(true)
    return userData
  }

  it('holds no Account row, although the file it was copied holds one, and keeps every other built-in', () => {
    const userData = listed()
    expect(readFileSync(join(userData, 'integrations', 'builtins.json'), 'utf8')).toContain(MNEMONIC_ACCOUNT_ID)
    const session = open(userData, true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
    expect(session.entries().some((entry) => entry.id === GNOSIS_LIGHT_CLIENT_ID)).toBe(true)
    expect(session.entries().length).toBeGreaterThan(5)
  })

  it('holds no Account row from a profile that never saved one', () => {
    const session = open(profile(), true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(session)).toEqual([])
  })

  it('holds the row when the person turned on Allow in private windows in a normal window, and drops it again when they turn it off', () => {
    const userData = listed()
    const normal = open(userData)
    normal.seedBuiltIns(describeBuiltins(env))
    expect(normal.setPrivateWindows(MNEMONIC_ACCOUNT_ID, true).ok).toBe(true)
    const allowed = open(userData, true)
    allowed.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(allowed)).toEqual([MNEMONIC_ACCOUNT_ID])

    expect(normal.setPrivateWindows(MNEMONIC_ACCOUNT_ID, false).ok).toBe(true)
    const refused = open(userData, true)
    refused.seedBuiltIns(describeBuiltins(env))
    expect(accountRows(refused)).toEqual([])
  })

  it('cannot turn the row on itself', () => {
    const session = open(listed(), true)
    session.seedBuiltIns(describeBuiltins(env))
    expect(session.setPrivateWindows(MNEMONIC_ACCOUNT_ID, true)).toEqual({ ok: false, reason: 'private-session' })
    expect(accountRows(session)).toEqual([])
  })
})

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
