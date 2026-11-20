import { describe, expect, it } from 'vitest'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { markOf } from '../../../../main/integrations/builtins/marks.js'
import { VAULT_ACCOUNT_WORDS, VAULT_ENTRY_ID } from '../../../../main/integrations/builtins/passwords.js'
import { MNEMONIC_ACCOUNT_ID, MNEMONIC_ACCOUNT_NAME, MNEMONIC_ACCOUNT_WORDS } from '../../../../main/wallet/builtins.js'
import { VAULT_ACCOUNT_ID } from '../../../../main/passwords/vault-account.js'
import { OFFICIAL_MODULES } from '../../../../standards/official/index.js'
import { INDEX, TYPES, TYPE_VIEWS, infoFor } from '../registry.js'
import { placeFor } from '../router.js'
import type { IntegrationType } from '../types.js'
import { BUILT_IN_ACCOUNT, accountUnavailable, cryptoEnd, rowWords, setupWords, walletPlace } from '../wallet-words.js'

const row = (id: string, type: IntegrationType = 'account'): { id: string, type: IntegrationType } => ({ id, type })

describe('what the page copies from main', () => {
  it('names the built-in Account as main registers it', () => {
    expect(BUILT_IN_ACCOUNT).toEqual({ id: MNEMONIC_ACCOUNT_ID, name: MNEMONIC_ACCOUNT_NAME, words: MNEMONIC_ACCOUNT_WORDS, icon: markOf(MNEMONIC_ACCOUNT_ID) })
  })

  it('points every built-in Account at the place the wallet shows it', () => {
    const accounts = describeBuiltins({ modules: OFFICIAL_MODULES }).filter((each) => each.type === 'account')
    expect(accounts.map((each) => each.id).sort()).toEqual([MNEMONIC_ACCOUNT_ID, VAULT_ENTRY_ID].sort())
    for (const each of accounts) expect(walletPlace({ id: each.id, builtIn: true }), each.id).toBeDefined()
    expect(walletPlace({ id: MNEMONIC_ACCOUNT_ID, builtIn: true })).toBe('/accounts')
    expect(walletPlace({ id: VAULT_ENTRY_ID, builtIn: true })).toBe(`/accounts/${VAULT_ACCOUNT_ID}`)
  })

  it('sends rows the wallet does not hold nowhere', () => {
    expect(walletPlace({ id: 'https://site.example#ledger', builtIn: false })).toBeUndefined()
    expect(walletPlace({ id: MNEMONIC_ACCOUNT_ID, builtIn: false })).toBeUndefined()
    expect(walletPlace({ id: 'toString', builtIn: true })).toBeUndefined()
  })
})

describe('the words of a row', () => {
  it('reads each built-in Account and Address list by the words main registered', () => {
    const rows = describeBuiltins({ modules: OFFICIAL_MODULES })
    const words = (id: string): string | undefined => rowWords({ note: rows.find((each) => each.id === id)?.note })
    expect(words(MNEMONIC_ACCOUNT_ID)).toBe('Recovery phrase on this computer')
    expect(words(VAULT_ENTRY_ID)).toBe(VAULT_ACCOUNT_WORDS)
    expect(words('builtin:eth-metamask')).toBe("m/44'/60'/0'/0/i")
    expect(words('builtin:eth-ledger-live')).toBe("m/44'/60'/i'/0/0")
  })

  it('has none for a row that states none', () => {
    expect(rowWords({})).toBeUndefined()
  })
})

describe('the built-in Account in a private window', () => {
  it('is left out only where the window is private and holds no row of it', () => {
    expect(accountUnavailable([], true)).toBe(true)
    expect(accountUnavailable([row('https://site.example#ledger')], true)).toBe(true)
    expect(accountUnavailable([row(MNEMONIC_ACCOUNT_ID)], true)).toBe(false)
    expect(accountUnavailable([], false)).toBe(false)
  })

  it('is not a row of another type that happens to share the id', () => {
    expect(accountUnavailable([row(MNEMONIC_ACCOUNT_ID, 'crypto')], true)).toBe(true)
  })
})

describe('the end of a Crypto row', () => {
  it('reads Default for the active one, Idle for one that waits, and offers only Make default for one switched off', () => {
    expect(cryptoEnd({ state: 'on' })).toBe('default')
    expect(cryptoEnd({ state: 'idle' })).toBe('idle')
    expect(cryptoEnd({ state: 'off' })).toBe('make-default')
  })
})

describe('the three types in the page', () => {
  it('lists each in the index, answers its address, and draws it with a view of its own', () => {
    const labels = INDEX.flatMap((item) => item === 'separator' ? [] : [item.label])
    expect(labels).toEqual(['Network nodes', 'Name resolution', 'Loading', 'Scores', 'Tunnel', 'Catalogue', 'Search', 'Dashboard', 'Link schemes', 'Protocols', 'AI agent', 'Models', 'Payments', 'Standards', 'Accounts', 'Crypto', 'Address lists', 'Extensions', 'Libraries', 'Unpacked', 'Health'])
    for (const type of ['account', 'crypto', 'address-list'] as const) {
      expect(infoFor(type)?.type).toBe(type)
      expect(TYPE_VIEWS[type]).toBeDefined()
      expect(placeFor(`/integrations/type/${type}`).place).toEqual({ view: 'type', type })
    }
    expect(TYPES[0]?.type).toBe('network-node')
  })

  it('words the lines under their names as the page says them', () => {
    expect(infoFor('account')?.blurb).toBe('Accounts hold your keys and sign what you confirm.')
    expect(infoFor('crypto')?.blurb).toBe("One integration answers each coin's rules. The others stay idle.")
    expect(infoFor('address-list')?.blurb).toBe('Which addresses sites see for each coin.')
  })
})

describe('the words of the setup button', () => {
  it('reads Set up while an Account lists no account and Open once it lists one', () => {
    expect(setupWords(0)).toBe('Set up')
    expect(setupWords(1)).toBe('Open')
    expect(setupWords(12)).toBe('Open')
  })
})
