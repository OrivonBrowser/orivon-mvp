import { describe, expect, it } from 'vitest'
import { add, backToBuiltIn, makeDefault, remove, replaceActive, setState } from '../../integrations/registry-edit.js'
import type { RegistryEdit } from '../../integrations/registry-edit.js'
import { MAIN_GROUP_ID, MAX_ADDRESSES, allocateGroup, emptyTriageState, ensureIndex, forgetSite, groupOf, indexOf, setSiteChoice } from '../address-groups.js'
import type { TriageEdit, TriageState } from '../address-groups.js'
import { accountVerdicts, compatibleAccounts, listVerdicts, listsFor, placesOfCaller, siteAddressFor } from '../triage.js'
import type { SiteAddress, TriageSources } from '../triage.js'
import {
  BIP84, BIP86, BTC, BTC_REQUIRES, ETH, ETH_REQUIRES, LEDGER, LEDGER_LIVE, LEGACY, METAMASK, MNEMONIC, NIP06, NOSTR, VAULT,
  accountOffer, builtInRow, descriptor, freshSources, installedRow, list, registryOf
} from './fixtures.js'

const SHOP = 'https://shop.example'
const BANK = 'https://bank.eth'
const BANK_PAY = `integration:${BANK}#pay`

const rowOf = (id: string, key: string): { id: string, key: string } => ({ id: `builtin:${id}`, key })
const withEntries = (sources: TriageSources, edit: RegistryEdit): TriageSources => {
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return { ...sources, entries: edit.entries }
}
const state = (edit: TriageEdit): TriageState => {
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.state
}
const grouped = (at: TriageState, id: string, codes: string[] = [ETH]): TriageState => {
  const made = allocateGroup(at, { id, label: id, codes })
  if (!made.ok) throw new Error(`refused: ${made.reason}`)
  return made.state
}
const address = (sources: TriageSources, at: TriageState, principal: string, code = ETH, options = {}): SiteAddress => {
  const result = siteAddressFor(sources, at, principal, code, options)
  if (!result.ok) throw new Error(`no address: ${result.reason}`)
  return result.address
}
const ids = (lists: ReadonlyArray<{ id: string }>): string[] => lists.map((info) => info.id.replace('builtin:', ''))

describe('placesOfCaller', () => {
  const sources = freshSources()
  const silent: TriageSources = { ...sources, accounts: [] }

  it('holds the address a caller is given, told with no account answering', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    const places = placesOfCaller(silent, at, SHOP, BTC)
    for (const listId of ['builtin:btc-bip84', 'builtin:btc-bip86']) {
      const { path, scheme, format } = address(sources, at, SHOP, BTC, { listId })
      expect(places, listId).toContainEqual({ path, scheme, ...(format === undefined ? {} : { format }) })
    }
  })

  it('names the one list and account the person chose for a site', () => {
    let at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    at = state(setSiteChoice(at, { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-ledger-live', accountEntryId: 'builtin:mnemonic', accountId: 'main' }))
    expect(placesOfCaller(silent, at, SHOP, ETH)).toEqual([{ path: 'm/44\'/60\'/0\'/0/0', scheme: 'secp256k1-ecdsa', account: { entryId: 'builtin:mnemonic', id: 'main' } }])
  })

  it('has none for a caller that was given no index, and cannot tell while a list that is on has not described itself', () => {
    expect(placesOfCaller(silent, emptyTriageState(), SHOP, ETH)).toEqual([])
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    expect(placesOfCaller({ ...silent, lists: silent.lists.slice(1) }, at, SHOP, silent.lists[0]?.code ?? ETH)).toBeUndefined()
  })
})

describe('siteAddressFor', () => {
  const sources = freshSources()

  it('gives a principal with no choice the main group, the default account and the default list', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    expect(address(sources, at, SHOP)).toEqual({
      principal: SHOP, code: ETH, accountEntryId: 'builtin:mnemonic', accountId: 'main', listId: 'builtin:eth-metamask', groupId: MAIN_GROUP_ID, index: 0,
      path: 'm/44\'/60\'/0\'/0/0', scheme: 'secp256k1-ecdsa'
    })
  })

  it('answers no-index until the group holds an index for the code', () => {
    expect(siteAddressFor(sources, emptyTriageState(), SHOP, ETH)).toEqual({ ok: false, reason: 'no-index' })
  })

  it('gives a site its separate group\'s own index, and the main group keeps its own', () => {
    const at = state(setSiteChoice(grouped(emptyTriageState(), 'shop'), { principal: SHOP, code: ETH, groupId: 'shop' }))
    expect(address(sources, at, SHOP).path).toBe(`m/44'/60'/0'/0/${String(MAX_ADDRESSES)}`)
    expect(address(sources, at, 'https://other.example').path).toBe('m/44\'/60\'/0\'/0/0')
  })

  it('uses the list a site chose, at the group\'s same index', () => {
    let at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    at = state(setSiteChoice(at, { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-ledger-live' }))
    const chosen = address(sources, at, SHOP)
    expect(chosen.listId).toBe('builtin:eth-ledger-live')
    expect(chosen.path).toBe('m/44\'/60\'/0\'/0/0')
    at = state(setSiteChoice(grouped(at, 'g'), { principal: SHOP, code: ETH, groupId: 'g', listId: 'builtin:eth-ledger-live' }))
    expect(address(sources, at, SHOP).path).toBe(`m/44'/60'/${String(MAX_ADDRESSES)}'/0/0`)
  })

  it('reads one index on another list when asked, and stores nothing', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    const payment = address(sources, at, SHOP, BTC)
    const ordinals = address(sources, at, SHOP, BTC, { listId: 'builtin:btc-bip86' })
    expect(payment).toMatchObject({ listId: 'builtin:btc-bip84', index: 0, path: 'm/84\'/0\'/0\'/0/0', format: 'p2wpkh' })
    expect(ordinals).toMatchObject({ listId: 'builtin:btc-bip86', index: 0, path: 'm/86\'/0\'/0\'/0/0', format: 'p2tr' })
    expect(at.choices).toEqual([])
  })

  it('leaves the second purpose out when its list is switched off', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, BTC))
    const off = withEntries(sources, setState(sources.entries, rowOf('btc-bip86', BTC), 'off'))
    expect(siteAddressFor(off, at, SHOP, BTC, { listId: 'builtin:btc-bip86' })).toEqual({ ok: false, reason: 'list-unavailable' })
    expect(siteAddressFor(off, at, SHOP, BTC).ok).toBe(true)
  })

  it('keys the choice on the calling principal: an integration called inside a site has its own', () => {
    let at = state(setSiteChoice(grouped(emptyTriageState(), 'bank'), { principal: BANK, code: ETH, groupId: 'bank' }))
    const bank = address(sources, at, BANK)
    const integration = address(sources, at, BANK_PAY)
    expect(bank.groupId).toBe('bank')
    expect(integration.groupId).toBe(MAIN_GROUP_ID)
    expect(integration.path).not.toBe(bank.path)
    at = state(setSiteChoice(at, { principal: BANK_PAY, code: ETH, groupId: MAIN_GROUP_ID }))
    expect(address(sources, at, BANK_PAY).path).toBe(integration.path)
    expect(address(sources, at, BANK).path).toBe(bank.path)
  })

  it('names the reason when nothing can answer', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    expect(siteAddressFor({ ...sources, accounts: [] }, at, SHOP, ETH)).toEqual({ ok: false, reason: 'no-account' })
    expect(siteAddressFor(sources, at, SHOP, 'XMR_0_1')).toEqual({ ok: false, reason: 'no-crypto' })
    const noLists = withEntries(sources, setState(sources.entries, rowOf('eth-metamask', ETH), 'off'))
    expect(siteAddressFor(withEntries(noLists, setState(noLists.entries, rowOf('eth-ledger-live', ETH), 'off')), at, SHOP, ETH)).toEqual({ ok: false, reason: 'no-list' })
    const named = state(setSiteChoice(at, { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'builtin:mnemonic', accountId: 'gone' }))
    expect(siteAddressFor(sources, named, SHOP, ETH)).toEqual({ ok: false, reason: 'account-unavailable' })
    const listed = state(setSiteChoice(at, { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:removed' }))
    expect(siteAddressFor(sources, listed, SHOP, ETH)).toEqual({ ok: false, reason: 'list-unavailable' })
  })

  it('does not fall back to another account when the chosen one is gone', () => {
    const two = { ...sources, accounts: [accountOffer('main', MNEMONIC), accountOffer('second', MNEMONIC, 'builtin:mnemonic', { createdAt: 2 })] }
    const at = state(setSiteChoice(emptyTriageState(), { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'builtin:mnemonic', accountId: 'second' }))
    expect(address(two, at, SHOP).accountId).toBe('second')
    expect(siteAddressFor(sources, at, SHOP, ETH)).toEqual({ ok: false, reason: 'account-unavailable' })
  })

  it('tells two providers\' accounts of one id apart by the provider\'s registry id', () => {
    const rows = [builtInRow('mnemonic', 'account', 'account'), installedRow({ type: 'account', id: 'other', name: 'Other', descriptors: MNEMONIC }, 'account')]
    const mixed: TriageSources = { ...sources, entries: registryOf(...rows, builtInRow('eth', 'crypto', ETH), builtInRow('eth-metamask', 'address-list', ETH)), accounts: [accountOffer('main', MNEMONIC), accountOffer('main', MNEMONIC, 'https://site.example#other')] }
    const at = state(setSiteChoice(emptyTriageState(), { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, accountEntryId: 'https://site.example#other', accountId: 'main' }))
    expect(address(mixed, at, SHOP).accountEntryId).toBe('https://site.example#other')
    expect(address(mixed, state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH)), SHOP).accountEntryId).toBe('builtin:mnemonic')
  })

  it('answers plain data a message can carry', () => {
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    const found = address(sources, at, SHOP)
    expect(structuredClone(found)).toEqual(found)
  })
})

describe('listsFor', () => {
  const sources = freshSources()

  it('puts the registry\'s default first and the rest in the person\'s order', () => {
    expect(ids(listsFor(sources, ETH))).toEqual(['eth-metamask', 'eth-ledger-live'])
    const moved = withEntries(sources, makeDefault(sources.entries, rowOf('eth-ledger-live', ETH)))
    expect(ids(listsFor(moved, ETH))).toEqual(['eth-ledger-live', 'eth-metamask'])
  })

  it('skips an entry that is off, and a default that is off passes to the next', () => {
    const off = withEntries(sources, setState(sources.entries, rowOf('eth-metamask', ETH), 'off'))
    expect(ids(listsFor(off, ETH))).toEqual(['eth-ledger-live'])
  })

  it('offers only the lists of its own code', () => {
    expect(ids(listsFor(sources, BTC))).toEqual(['btc-bip84', 'btc-bip86'])
    expect(ids(listsFor(sources, NOSTR))).toEqual(['nostr-nip06'])
  })

  it('offers no list for a code with no active Crypto', () => {
    const idle = withEntries(sources, setState(sources.entries, rowOf('eth', ETH), 'off'))
    expect(listsFor(idle, ETH)).toEqual([])
    expect(listVerdicts(idle, ETH).every((verdict) => !verdict.ok && verdict.reason === 'no-crypto')).toBe(true)
  })

  it('skips a fixed default for the first derivation list, and shows the fixed list only in the views', () => {
    const watch = { id: 'builtin:eth-watch', code: ETH, label: 'Watched', kind: 'fixed' as const }
    const rows = [builtInRow('mnemonic', 'account', 'account'), builtInRow('eth', 'crypto', ETH), ...['eth-watch', 'eth-metamask', 'eth-ledger-live'].map((name) => builtInRow(name, 'address-list', ETH))]
    const withWatch: TriageSources = { ...sources, entries: registryOf(...rows), lists: [watch, METAMASK, LEDGER_LIVE] }
    expect(withWatch.entries.find((entry) => entry.isDefault === true)?.id).toBe('builtin:eth-watch')
    expect(ids(listsFor(withWatch, ETH))).toEqual(['eth-metamask', 'eth-ledger-live'])
    const verdicts = listVerdicts(withWatch, ETH)
    expect(verdicts[0]).toMatchObject({ ok: false, reason: 'view-only', isDefault: true })
    expect(verdicts.filter((verdict) => verdict.ok)).toHaveLength(2)
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    expect(address(withWatch, at, SHOP).listId).toBe('builtin:eth-metamask')
    const chosen = state(setSiteChoice(at, { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-watch' }))
    expect(siteAddressFor(withWatch, chosen, SHOP, ETH)).toEqual({ ok: false, reason: 'list-unavailable' })
  })

  it('refuses a third-party list whose template reaches another coin\'s keys, with a reason', () => {
    const nostrPath = list('eth-nostr-path', ETH, 'm/44\'/1237\'/{i}\'/0/0')
    const bitcoinPath = list('eth-bitcoin-path', ETH, 'm/84\'/0\'/0\'/0/{i}')
    const wide = list('eth-wide', ETH, 'm/{i}')
    const broken = list('eth-broken', ETH, 'm/44\'/60\'/0\'/0/{j}')
    const base = freshSources()
    const hostile: TriageSources = {
      ...base,
      entries: registryOf(builtInRow('mnemonic', 'account', 'account'), builtInRow('eth', 'crypto', ETH), ...[nostrPath, bitcoinPath, wide, broken, METAMASK].map((info) => builtInRow(info.id.replace('builtin:', ''), 'address-list', ETH))),
      lists: [nostrPath, bitcoinPath, wide, broken, METAMASK]
    }
    expect(hostile.entries.find((entry) => entry.isDefault === true)?.id).toBe('builtin:eth-nostr-path')
    expect(ids(listsFor(hostile, ETH))).toEqual(['eth-metamask'])
    expect(Object.fromEntries(listVerdicts(hostile, ETH).map((verdict) => [verdict.list.id.replace('builtin:', ''), verdict.ok ? 'ok' : verdict.reason]))).toEqual({
      'eth-nostr-path': 'outside-crypto', 'eth-bitcoin-path': 'outside-crypto', 'eth-wide': 'outside-crypto', 'eth-broken': 'bad-template', 'eth-metamask': 'ok'
    })
    const at = state(ensureIndex(emptyTriageState(), MAIN_GROUP_ID, ETH))
    expect(address(hostile, at, SHOP).listId).toBe('builtin:eth-metamask')
  })

  it('refuses a list whose template its account cannot derive', () => {
    const ledger = compatibleAccounts({ ...sources, accounts: [accountOffer('nano', LEDGER, 'builtin:mnemonic')] }, ETH)[0]
    expect(ledger).toBeDefined()
    expect(ids(listsFor(sources, ETH, ledger))).toEqual(['eth-ledger-live'])
    expect(listVerdicts(sources, ETH, ledger)[0]).toMatchObject({ ok: false, reason: 'account-cannot-derive' })
  })

  it('derives a list from any descriptor of the account that serves the Crypto, and takes the scheme from it', () => {
    const two = [descriptor('secp256k1-ecdsa', ['m/44\'/60\'/0\'/0/{0-*}']), descriptor('secp256k1-ecdsa', ['m/44\'/60\'/{0-*}\'/0/0'])]
    const both: TriageSources = { ...sources, accounts: [accountOffer('multi', two)] }
    const account = compatibleAccounts(both, ETH)[0]
    expect(account?.descriptor).toBe(two[0])
    expect(ids(listsFor(both, ETH, account))).toEqual(['eth-metamask', 'eth-ledger-live'])
    expect(listVerdicts(both, ETH, account)[1]).toMatchObject({ ok: true, descriptor: two[1] })
    const at = state(ensureIndex(state(setSiteChoice(emptyTriageState(), { principal: SHOP, code: ETH, groupId: MAIN_GROUP_ID, listId: 'builtin:eth-ledger-live' })), MAIN_GROUP_ID, ETH))
    expect(address(both, at, SHOP).path).toBe('m/44\'/60\'/0\'/0/0')
  })

  it('ignores a list with no registry row and a row with no list', () => {
    const extra = list('eth-orphan', ETH, 'm/44\'/60\'/0\'/1/{i}')
    expect(ids(listsFor({ ...sources, lists: [...sources.lists, extra] }, ETH))).toEqual(['eth-metamask', 'eth-ledger-live'])
    expect(ids(listsFor({ ...sources, lists: sources.lists.filter((info) => info.id !== METAMASK.id) }, ETH))).toEqual(['eth-ledger-live'])
  })

  it('does not read the registry\'s state out of the lists it answers', () => {
    expect(structuredClone(listsFor(sources, ETH))).toEqual(listsFor(sources, ETH))
    expect(listsFor(sources, ETH).every((info) => !('isDefault' in info) && !('state' in info))).toBe(true)
  })
})

describe('compatibleAccounts', () => {
  const sources = freshSources()

  it('places the mnemonic Account under each coin, the Ledger under Ethereum only, and the vault under none', () => {
    const all: TriageSources = { ...sources, accounts: [accountOffer('main', MNEMONIC), accountOffer('nano', LEDGER), accountOffer('vault', VAULT)] }
    const names = (code: string): string[] => compatibleAccounts(all, code).map((found) => found.offer.summary.id)
    expect(names(ETH)).toEqual(['main', 'nano'])
    expect(names(BTC)).toEqual(['main'])
    expect(names(NOSTR)).toEqual(['main'])
    expect(accountVerdicts(all, ETH).find((verdict) => verdict.offer.summary.id === 'vault')).toMatchObject({ ok: false, reason: 'scheme' })
  })

  it('never places a vault with an empty key list, even when its scheme and capabilities match', () => {
    const lookalike = [descriptor('secp256k1-ecdsa', [])]
    expect(accountVerdicts({ ...sources, accounts: [accountOffer('vault', lookalike)] }, ETH)[0]).toMatchObject({ ok: false, reason: 'no-key-path' })
  })

  it('refuses a descriptor that lacks a field the Crypto names, with its own reason', () => {
    const named = { ...sources, cryptos: [{ id: 'builtin:eth', code: ETH, requires: { ...ETH_REQUIRES, chain: 'ethereum' } }] }
    const reason = (descriptors: ReturnType<typeof descriptor>[]): unknown => accountVerdicts({ ...named, accounts: [accountOffer('a', descriptors)] }, ETH)[0]
    expect(reason([descriptor('secp256k1-ecdsa', ['m/{*}'])])).toMatchObject({ ok: false, reason: 'chain-missing' })
    expect(reason([{ ...descriptor('secp256k1-ecdsa', ['m/{*}']), context: { chain: 'bitcoin', maxPayloadSize: 10 } }])).toMatchObject({ ok: false, reason: 'chain-differs' })
    expect(reason([{ ...descriptor('secp256k1-ecdsa', ['m/{*}']), context: { chain: 'ethereum', maxPayloadSize: 10 } }])).toMatchObject({ ok: true })
    const network = { ...sources, cryptos: [{ id: 'builtin:eth', code: ETH, requires: { ...ETH_REQUIRES, network: 'mainnet' } }] }
    expect(accountVerdicts({ ...network, accounts: [accountOffer('a', MNEMONIC)] }, ETH)[0]).toMatchObject({ ok: false, reason: 'network-missing' })
  })

  it('serves a Nostr Crypto only with an Account that offers the cipher', () => {
    const without = [descriptor('secp256k1-schnorr', ['m/{*}'])]
    expect(compatibleAccounts({ ...sources, accounts: [accountOffer('plain', without)] }, NOSTR)).toEqual([])
    expect(accountVerdicts({ ...sources, accounts: [accountOffer('plain', without)] }, NOSTR)[0]).toMatchObject({ ok: false, reason: 'capability' })
  })

  it('refuses a descriptor that is not well-formed, and an account with none', () => {
    const transport = { ...descriptor('secp256k1-ecdsa', ['m/{*}']), key: { keyList: ['m/{*}'], held: 'here' as const, transport: 'BTC_NET_0_1' } }
    expect(accountVerdicts({ ...sources, accounts: [accountOffer('bad', [transport])] }, ETH)[0]).toMatchObject({ ok: false, reason: 'invalid-descriptor' })
    expect(accountVerdicts({ ...sources, accounts: [accountOffer('empty', [])] }, ETH)[0]).toMatchObject({ ok: false, reason: 'no-descriptor' })
  })

  it('leaves out an account whose provider is off, and orders by the provider\'s place then age', () => {
    const rows = [builtInRow('mnemonic', 'account', 'account'), installedRow({ type: 'account', id: 'late', name: 'Late', descriptors: MNEMONIC }, 'account'), builtInRow('eth', 'crypto', ETH)]
    const entries = registryOf(...rows)
    const accounts = [accountOffer('x', MNEMONIC, 'https://site.example#late', { createdAt: 1 }), accountOffer('b', MNEMONIC, 'builtin:mnemonic', { createdAt: 5 }), accountOffer('a', MNEMONIC, 'builtin:mnemonic', { createdAt: 5 }), accountOffer('old', MNEMONIC, 'builtin:mnemonic', { createdAt: 2 })]
    const view: TriageSources = { ...sources, entries, accounts }
    expect(compatibleAccounts(view, ETH).map((found) => found.offer.summary.id)).toEqual(['old', 'a', 'b', 'x'])
    const off = withEntries(view, setState(entries, { id: 'https://site.example#late', key: 'account' }, 'off'))
    expect(compatibleAccounts(off, ETH).map((found) => found.offer.summary.id)).toEqual(['old', 'a', 'b'])
    expect(accountVerdicts(off, ETH).at(-1)).toMatchObject({ ok: false, reason: 'provider-off' })
  })

  it('answers nothing for a code whose Crypto is idle', () => {
    const idle = withEntries(sources, setState(sources.entries, rowOf('eth', ETH), 'off'))
    expect(compatibleAccounts(idle, ETH)).toEqual([])
    expect(accountVerdicts(idle, ETH)[0]).toMatchObject({ ok: false, reason: 'no-crypto' })
  })
})

describe('a replaced Crypto', () => {
  it('follows the registry: the active Crypto\'s requirements decide, and the idle one\'s do not', () => {
    const base = freshSources()
    const narrow = { id: 'https://crypto.example#eth', code: ETH, requires: { ...ETH_REQUIRES, keyList: ['m/44\'/60\'/0\'/0/{0-*}'] } }
    const rows = [
      builtInRow('mnemonic', 'account', 'account'), builtInRow('eth', 'crypto', ETH), installedRow({ type: 'crypto', id: 'eth', name: 'Third', codes: [ETH] }, ETH, 'https://crypto.example'),
      builtInRow('eth-metamask', 'address-list', ETH), builtInRow('eth-ledger-live', 'address-list', ETH)
    ]
    const sources: TriageSources = { ...base, entries: registryOf(...rows), cryptos: [...base.cryptos, narrow] }
    expect(ids(listsFor(sources, ETH))).toEqual(['eth-metamask', 'eth-ledger-live'])
    const swapped = replaceActive(sources.entries, { id: 'https://crypto.example#eth', key: ETH })
    if (!swapped.ok) throw new Error(swapped.reason)
    expect(ids(listsFor({ ...sources, entries: swapped.entries }, ETH))).toEqual(['eth-metamask'])
    expect(ids(listsFor(withEntries(sources, backToBuiltIn(swapped.entries, 'crypto', ETH)), ETH))).toEqual(['eth-metamask', 'eth-ledger-live'])
  })
})

describe('no two groups share an address, through every change the registry and the person can make', () => {
  it('holds across allocations, list and account switches, setDefault, list removal and reinstall, and forget', () => {
    let sources = freshSources({ accounts: [accountOffer('main', MNEMONIC), accountOffer('second', MNEMONIC, 'builtin:mnemonic', { createdAt: 2 })] })
    const rows = [builtInRow('mnemonic', 'account', 'account'), builtInRow('eth', 'crypto', ETH), installedRow({ type: 'address-list', id: 'extra', name: 'Extra', codes: [ETH] }, ETH)]
    sources = { ...sources, entries: registryOf(...rows, builtInRow('eth-metamask', 'address-list', ETH), builtInRow('eth-ledger-live', 'address-list', ETH), builtInRow('eth-legacy', 'address-list', ETH)), lists: [METAMASK, LEDGER_LIVE, LEGACY, list('extra', ETH, 'm/44\'/60\'/0\'/2/{i}', { id: 'https://site.example#extra' })] }
    const origins = ['https://a.example', 'https://b.example', 'https://c.example', 'https://d.example', 'https://e.example', 'https://f.example']
    let at = emptyTriageState()
    const connect = (origin: string, groupId: string, extra: { listId?: string, accountId?: string } = {}): void => {
      at = state(setSiteChoice(at, { principal: origin, code: ETH, groupId, ...extra, ...(extra.accountId === undefined ? {} : { accountEntryId: 'builtin:mnemonic' }) }))
    }
    const separate = (id: string): string => {
      const made = allocateGroup(at, { id, label: id, codes: [ETH] })
      if (!made.ok) throw new Error(made.reason)
      at = made.state
      return id
    }
    const sharedByDifferentGroups = (): string[] => {
      const found = new Map<string, string>()
      const clashes: string[] = []
      for (const origin of origins) {
        const result = siteAddressFor(sources, at, origin, ETH)
        if (!result.ok) continue
        const key = `${result.address.accountEntryId}/${result.address.accountId}:${result.address.path}`
        const other = found.get(key)
        if (other !== undefined && groupOf(at, other) !== undefined && other !== result.address.groupId) clashes.push(`${origin} shares ${key} with group ${other}`)
        found.set(key, result.address.groupId)
      }
      return clashes
    }

    at = state(ensureIndex(at, MAIN_GROUP_ID, ETH))
    connect(origins[0] as string, MAIN_GROUP_ID)
    connect(origins[1] as string, separate('g1'))
    connect(origins[2] as string, separate('g2'))
    connect(origins[3] as string, MAIN_GROUP_ID, { listId: 'builtin:eth-legacy' })
    expect(sharedByDifferentGroups()).toEqual([])

    connect(origins[1] as string, 'g1', { listId: 'builtin:eth-ledger-live' })
    connect(origins[2] as string, 'g2', { accountId: 'second' })
    sources = withEntries(sources, makeDefault(sources.entries, rowOf('eth-legacy', ETH)))
    expect(sharedByDifferentGroups()).toEqual([])

    const EXTRA = 'https://site.example#extra'
    const extraRow = installedRow({ type: 'address-list', id: 'extra', name: 'Extra', codes: [ETH] }, ETH)
    connect(origins[4] as string, separate('gx'), { listId: EXTRA })
    expect(sharedByDifferentGroups()).toEqual([])
    sources = withEntries(sources, remove(sources.entries, { id: EXTRA, key: ETH }))
    sources = withEntries(sources, add(sources.entries, extraRow))
    connect(origins[5] as string, separate('gy'), { listId: EXTRA })
    connect(origins[4] as string, separate('g3'))
    at = forgetSite(at, origins[1] as string)
    connect(origins[1] as string, separate('g4'))
    sources = withEntries(sources, setState(sources.entries, rowOf('eth-ledger-live', ETH), 'off'))
    sources = withEntries(sources, setState(sources.entries, rowOf('eth-ledger-live', ETH), 'on'))
    connect(origins[3] as string, separate('g5'))

    expect(sharedByDifferentGroups()).toEqual([])
    const held = at.groups.map((group) => indexOf(group, ETH))
    expect(new Set(held).size).toBe(held.length)
    expect(held).toEqual([0, ...Array.from({ length: 7 }, (_, at) => MAX_ADDRESSES + at)])
    expect(at.next[ETH]).toBe(MAX_ADDRESSES + 7)
    for (const origin of origins) expect(siteAddressFor(sources, at, origin, ETH).ok).toBe(true)
  })
})
