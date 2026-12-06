import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { makeDefault, setState } from '../../../integrations/registry-edit.js'
import { ORIGIN, installed } from '../../integrations/tests/support.js'
import { btcTestCryptoOffer } from './btc-package-support.js'
import { ETH_TEST_CRYPTO_ID, ethTestCryptoOffer } from './eth-package-support.js'
import { MAX_OWN_INDEXES } from '../../../wallet/address-groups.js'
import { createWalletService } from '../wallet-service.js'
import { createWalletEvents } from '../wallet-events.js'
import { createTriageStore } from '../triage-store.js'
import { OTHER_SITE, SITE, walletFixture } from './wallet-fixture.js'
import type { AccountProvider } from '../../../wallet/account.js'
import { TEST_LISTS, withTestLists } from './wallet-lists.js'

describe('the addresses a caller is given', () => {
  it('keeps the index before it answers, and gives every caller of the main group the same one', async () => {
    const fixture = await walletFixture()
    const first = await fixture.service.siteAddress(SITE, 'ETH_0_1')
    expect(first).toMatchObject({ ok: true, address: { path: 'm/44\'/60\'/0\'/0/0', index: 0, listId: 'builtin:eth-metamask', accountEntryId: FIXTURE_ACCOUNT_ID } })
    expect(fixture.triage.state().next).toEqual({ ETH_0_1: 1 })
    expect(await fixture.service.siteAddress(OTHER_SITE, 'ETH_0_1')).toEqual({ ok: true, address: expect.objectContaining({ index: 0, principal: OTHER_SITE }) })
    expect(fixture.triage.state().next).toEqual({ ETH_0_1: 1 })
  })

  it('takes no index when it has no account or no list to answer with', async () => {
    const fixture = await walletFixture()
    const none: AccountProvider = { ...fixture.account, accountList: async () => [] }
    const service = createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: none }], triage: fixture.triage, kindOf: () => undefined, events: createWalletEvents(), installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS }) })
    expect(await service.siteAddress(SITE, 'ETH_0_1')).toEqual({ ok: false, reason: 'no-account' })
    expect(fixture.triage.state().next).toEqual({})
  })

  it('asks the lists of its code alone, and once more after the first reads that were on their way have ended when a list or an Account was not there', async () => {
    const fixture = await walletFixture()
    const asked: Array<{ code?: string, settled?: boolean } | undefined> = []
    let account: AccountProvider['accountList'] = async () => []
    let ended = 0
    const service = createWalletService({
      entries: () => fixture.integrations.entries(),
      accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: { ...fixture.account, accountList: async () => await account() } }],
      triage: fixture.triage,
      kindOf: () => undefined,
      events: createWalletEvents(),
      installed: async (wanted) => { asked.push(wanted); return { cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: wanted?.settled === true ? TEST_LISTS : [] } },
      firstReadsEnd: async () => { ended += 1; account = fixture.account.accountList }
    })
    expect(await service.siteAddress(SITE, 'ETH_0_1')).toMatchObject({ ok: true, address: { path: 'm/44\'/60\'/0\'/0/0' } })
    expect(asked).toEqual([{ code: 'ETH_0_1' }, { code: 'ETH_0_1', settled: true }])
    expect(ended).toBe(1)
    // A call that found what it needs asks once and waits for no read.
    asked.length = 0
    const found = await createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }], triage: fixture.triage, kindOf: () => undefined, events: createWalletEvents(), installed: async (wanted) => { asked.push(wanted); return { cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS } }, firstReadsEnd: async () => { ended += 1 } }).siteAddress(OTHER_SITE, 'ETH_0_1')
    expect(found.ok).toBe(true)
    expect(asked).toEqual([{ code: 'ETH_0_1' }])
    expect(ended).toBe(1)
  })

  it('says whether an Account answers without asking for any list', async () => {
    const fixture = await walletFixture()
    const asked: Array<{ none?: boolean } | undefined> = []
    const service = createWalletService({
      entries: () => fixture.integrations.entries(),
      accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }],
      triage: fixture.triage,
      kindOf: () => undefined,
      events: createWalletEvents(),
      installed: async (wanted) => { asked.push(wanted); return { cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: [] } }
    })
    expect(await service.available('ETH_0_1')).toBe(true)
    expect(asked).toEqual([{ none: true }])
  })

  it('is refused, and keeps nothing, when the index cannot be kept', async () => {
    const fixture = await walletFixture()
    const refusing = { ...fixture.triage, edit: () => ({ ok: false as const, reason: 'unwritable' as const }) }
    const service = createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }], triage: refusing, kindOf: () => undefined, events: createWalletEvents(), installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS }) })
    expect(await service.siteAddress(SITE, 'ETH_0_1')).toEqual({ ok: false, reason: 'no-index' })
  })

  it('counts each code on its own', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'ETH_0_1')
    await fixture.service.siteAddress(SITE, 'BTC_0_1')
    await fixture.service.siteAddress(SITE, 'NOSTR_0_1')
    expect(fixture.triage.state().next).toEqual({ ETH_0_1: 1, BTC_0_1: 1, NOSTR_0_1: 1 })
  })
})

describe('a fresh address no caller holds', () => {
  it('is the next unused index of the list the caller is given, kept before it is answered, and no group or caller ever holds it', async () => {
    const fixture = await walletFixture()
    const main = await fixture.service.siteAddress(SITE, 'BTC_0_1')
    const first = await fixture.service.freshAddress(SITE, 'BTC_0_1')
    expect(main).toMatchObject({ ok: true, address: { index: 0, path: 'm/84\'/0\'/0\'/0/0' } })
    expect(first).toMatchObject({ ok: true, address: { index: 1, path: 'm/84\'/0\'/0\'/0/1', listId: 'builtin:btc-bip84', accountEntryId: FIXTURE_ACCOUNT_ID } })
    expect(fixture.triage.state().next).toEqual({ BTC_0_1: 2 })
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 2, path: 'm/84\'/0\'/0\'/0/2' } })
    expect(await fixture.service.siteAddress(OTHER_SITE, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
    expect(Object.values(fixture.triage.state().groups).flatMap((group) => group.indexes['BTC_0_1'] ?? [])).toEqual([0])
  })

  it('gives the main address its index first when the caller had none, so the first address of a code is still the main one', async () => {
    const fixture = await walletFixture()
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 1 } })
    expect(await fixture.service.siteAddress(SITE, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
  })

  it('is refused as unwritable, and takes nothing, when the index cannot be kept, and as no-account when no Account can answer', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'BTC_0_1')
    const before = fixture.triage.state()
    const refusing = { ...fixture.triage, edit: () => ({ ok: false as const, reason: 'unwritable' as const }) }
    const service = createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }], triage: refusing, kindOf: () => undefined, events: createWalletEvents(), installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS }) })
    expect(await service.freshAddress(SITE, 'BTC_0_1')).toEqual({ ok: false, reason: 'unwritable' })
    const none: AccountProvider = { ...fixture.account, accountList: async () => [] }
    const empty = createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: none }], triage: fixture.triage, kindOf: () => undefined, events: createWalletEvents(), installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS }) })
    expect(await empty.freshAddress(SITE, 'BTC_0_1')).toEqual({ ok: false, reason: 'no-account' })
    expect(fixture.triage.state()).toEqual(before)
  })
})

describe('a fresh address kept only once it is proved', () => {
  it('is shown to the caller at the index it would take, and takes nothing when the proof fails, throws or is answered after the caller gave up', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'BTC_0_1')
    const before = fixture.triage.state()
    const seen: number[] = []
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1', { prove: async (address) => { seen.push(address.index); return false } })).toEqual({ ok: false, reason: 'unproven' })
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1', { prove: async () => { throw new Error('the Account hung up') } })).toEqual({ ok: false, reason: 'unproven' })
    const stop = new AbortController()
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1', { prove: async () => { stop.abort(); return true }, signal: stop.signal })).toEqual({ ok: false, reason: 'stopped' })
    expect(seen).toEqual([1])
    expect(fixture.triage.state()).toEqual(before)
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1', { prove: async () => true })).toMatchObject({ ok: true, address: { index: 1 } })
  })

  it('is refused for the cap before the caller is asked to prove anything', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'BTC_0_1')
    for (let taken = 0; taken < MAX_OWN_INDEXES; taken++) expect(await fixture.service.freshAddress(SITE, 'BTC_0_1')).toMatchObject({ ok: true })
    let proved = 0
    expect(await fixture.service.freshAddress(SITE, 'BTC_0_1', { prove: async () => { proved += 1; return true } })).toEqual({ ok: false, reason: 'too-many' })
    expect(proved).toBe(0)
  })
})

describe('whether an Account can answer', () => {
  it('is yes for each of the three codes while the Account row and the Crypto row are on', async () => {
    const fixture = await walletFixture()
    expect(await Promise.all(['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1'].map(async (code) => await fixture.service.available(code)))).toEqual([true, true, true])
  })

  it('is no for every code when the Account is switched off, and for one code when its Crypto is', async () => {
    const fixture = await walletFixture()
    expect(fixture.integrations.change((entries) => setState(entries, { id: ETH_TEST_CRYPTO_ID, key: 'ETH_0_1' }, 'off')).ok).toBe(true)
    expect(await fixture.service.available('ETH_0_1')).toBe(false)
    expect(await fixture.service.available('BTC_0_1')).toBe(true)
    expect(fixture.integrations.change((entries) => setState(entries, { id: FIXTURE_ACCOUNT_ID, key: 'account' }, 'off')).ok).toBe(true)
    expect(await fixture.service.available('BTC_0_1')).toBe(false)
  })

  it('is no when the Account has none that is ready, as a locked keyring leaves it', async () => {
    const fixture = await walletFixture()
    const locked: AccountProvider = { ...fixture.account, accountList: async () => (await fixture.account.accountList()).map((summary) => ({ ...summary, state: 'locked' as const })) }
    const service = createWalletService({ ...withTestLists, entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: locked }], triage: createTriageStore({ log: () => {} }), kindOf: () => undefined, events: createWalletEvents() })
    expect(await service.available('ETH_0_1')).toBe(false)
  })

  it('is no when the Account cannot be listed', async () => {
    const fixture = await walletFixture()
    const broken: AccountProvider = { ...fixture.account, accountList: async () => { throw new Error('the signer is gone') } }
    const service = createWalletService({ ...withTestLists, entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: broken }], triage: createTriageStore({ log: () => {} }), kindOf: () => undefined, events: createWalletEvents(), log: () => {} })
    expect(await service.available('ETH_0_1')).toBe(false)
  })
})

describe('the lists a caller may choose', () => {
  it('are the usable ones, the default flagged, and a test network\'s off until turned on', async () => {
    const fixture = await walletFixture()
    expect(await fixture.service.usableLists('BTC_0_1')).toEqual([
      { id: 'builtin:btc-bip84', label: 'Bitcoin Native SegWit (bc1q)', format: 'p2wpkh', isDefault: true },
      { id: 'builtin:btc-bip86', label: 'Bitcoin Taproot (bc1p)', format: 'p2tr', isDefault: false }
    ])
    expect((await fixture.service.usableLists('ETH_0_1')).map((list) => [list.id, list.isDefault])).toEqual([['builtin:eth-metamask', true], ['builtin:eth-ledger-live', false], ['builtin:eth-legacy', false]])
  })
})

describe('the lists the person installed', () => {
  const declaration: Integration = { type: 'address-list', id: 'mine', name: 'Mine', codes: ['ETH_0_1'] }
  const id = `${ORIGIN}#mine`

  it('give a caller the address at the template the list described, once the list is the default', async () => {
    const fixture = await walletFixture()
    fixture.integrations.install(installed(declaration, 'ETH_0_1'))
    fixture.integrations.change((entries) => makeDefault(entries, { id, key: 'ETH_0_1' }))
    const offered = { id, code: 'ETH_0_1', label: 'Mine', kind: 'derivation' as const, pathTemplate: 'm/44\'/60\'/0\'/1/{i}' }
    const service = createWalletService({
      ...withTestLists,
      entries: () => fixture.integrations.entries(),
      accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }],
      triage: fixture.triage,
      kindOf: () => undefined,
      events: createWalletEvents(),
      installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: [offered] })
    })
    expect(await service.siteAddress(SITE, 'ETH_0_1')).toMatchObject({ ok: true, address: { path: 'm/44\'/60\'/0\'/1/0', listId: id } })
    expect((await service.usableLists('ETH_0_1')).map((list) => [list.id, list.isDefault])).toContainEqual([id, true])
  })

  it('are not offered when the installed list answers nothing', async () => {
    const fixture = await walletFixture()
    fixture.integrations.install(installed(declaration, 'ETH_0_1'))
    fixture.integrations.change((entries) => makeDefault(entries, { id, key: 'ETH_0_1' }))
    const service = createWalletService({ entries: () => fixture.integrations.entries(), accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }], triage: fixture.triage, kindOf: () => undefined, events: createWalletEvents(), installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS }) })
    expect(await service.siteAddress(SITE, 'ETH_0_1')).toMatchObject({ ok: true, address: { path: 'm/44\'/60\'/0\'/0/0' } })
  })
})
