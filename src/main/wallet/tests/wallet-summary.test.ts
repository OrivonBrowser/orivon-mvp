import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { describe, expect, it, vi } from 'vitest'
import type { AccountProvider } from '../../../wallet/account.js'
import { compatibleAccounts } from '../../../wallet/triage.js'
import type { AccountOffer, TriageSources } from '../../../wallet/triage.js'
import type { AccountDescriptor } from '../../../contracts/index.js'
import type { ChainBalance, HoldingsQuery } from '../holdings.js'
import type { CoinAsset } from '../../../contracts/index.js'

import { PRIVATE_ALLOWED, PRIVATE_HINT, PRIVATE_NOTICE } from '../wallet-popover-view.js'
import { mainIndexes } from '../holdings.js'
import type { PopoverView } from '../wallet-popover-view.js'
import { createWalletSummary, refOf } from '../wallet-summary.js'
import { createWalletEvents } from '../wallet-events.js'
import { createWalletService } from '../wallet-service.js'
import type { WalletService } from '../wallet-service.js'
import { BTC_ADDRESS_0, ETH_ADDRESS_0, SITE, walletFixture, testSpeller } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'
import { withTestLists } from './wallet-lists.js'

const NOW = 1_700_000_000_000
/** What is known of each coin's row, and the dollars for one of each, as a test says it. */
interface BalanceSnapshot {
  readonly ethereum: ChainBalance
  readonly bitcoin: ChainBalance
  readonly prices: { readonly ethereum?: string, readonly bitcoin?: string }
}
const PENDING: BalanceSnapshot = { ethereum: { state: 'pending' }, bitcoin: { state: 'pending' }, prices: {} }
const declared = (code: 'ETH_0_1' | 'BTC_0_1', asset: string, title: string, decimals: number, test?: true): CoinAsset => ({ code, asset, title, decimals, ...(test === undefined ? {} : { test }) })
const ASSETS = [
  declared('ETH_0_1', 'ETH', 'Ethereum', 18), declared('ETH_0_1', 'USDC', 'Ethereum', 6), declared('ETH_0_1', 'ETH@sepolia', 'Sepolia', 18, true),
  declared('ETH_0_1', 'USDC@sepolia', 'Sepolia', 6, true), declared('ETH_0_1', 'ETH@hoodi', 'Hoodi', 18, true), declared('BTC_0_1', 'BTC', 'Bitcoin', 8)
]
const TITLES: Readonly<Record<string, string>> = { ETH_0_1: 'Ethereum', BTC_0_1: 'Bitcoin', NOSTR_0_1: 'Nostr' }

interface Options {
  readonly isPrivate?: boolean
  readonly allowedInPrivate?: boolean
  readonly testnets?: boolean
  readonly ethNode?: 'on' | 'starting' | 'off'
  readonly snapshot?: BalanceSnapshot
  readonly assets?: readonly CoinAsset[]
  readonly accounts?: readonly { readonly entryId: string, readonly provider: AccountProvider }[]
  readonly sources?: (real: TriageSources) => TriageSources
  readonly speller?: WalletService['speller']
}

async function summaryOf (fixture: WalletFixture, options: Options = {}) {
  const service = options.accounts === undefined
    ? fixture.service
    : createWalletService({ ...withTestLists, entries: () => fixture.integrations.entries(), accounts: () => options.accounts ?? [], triage: fixture.triage, kindOf: () => undefined, installed: fixture.installed, speller: testSpeller, events: createWalletEvents() })
  const sources = vi.fn(async () => options.sources === undefined ? await service.sources() : options.sources(await service.sources()))
  const peeked: Array<Pick<HoldingsQuery, 'accountKey' | 'code' | 'asset'>> = []
  const read = vi.fn(async (query: HoldingsQuery) => { void query })
  const snapshot = options.snapshot ?? PENDING
  const peek = (query: Pick<HoldingsQuery, 'accountKey' | 'code' | 'asset'>) => {
    peeked.push(query)
    const chain = query.code === 'ETH_0_1' ? 'ethereum' : 'bitcoin'
    const usd = snapshot.prices[chain]
    return { balance: snapshot[chain], ...(usd === undefined ? {} : { usd }) }
  }
  const asked: string[] = []
  const summary = createWalletSummary({
    isPrivate: options.isPrivate ?? false,
    allowedInPrivate: () => options.allowedInPrivate ?? false,
    sources,
    accountOf: (entryId) => entryId === FIXTURE_ACCOUNT_ID ? fixture.account : service.accountOf(entryId),
    triage: () => fixture.triage.state(),
    speller: options.speller ?? testSpeller,
    holdings: { peek, read },
    assets: () => options.assets ?? ASSETS,
    title: (code) => TITLES[code] ?? code,
    recent: (limit) => fixture.log.recent(limit),
    testnets: () => options.testnets ?? false,
    nodeWord: (module) => { asked.push(module); return options.ethNode ?? 'on' },
    now: () => NOW
  })
  return { summary, sources, read, peeked, service, asked }
}

const ready = (view: PopoverView) => {
  if (view.state !== 'ready') throw new Error(`the view is ${view.state}`)
  return view
}

describe('the wallet popover in a private window', () => {
  it('says only that the wallet is not available and asks the wallet service for nothing', async () => {
    const fixture = await walletFixture()
    const { summary, sources, read, peeked } = await summaryOf(fixture, { isPrivate: true, allowedInPrivate: false, snapshot: PENDING })
    const built = await summary.build({})
    expect(built.view).toEqual({ state: 'private', notice: PRIVATE_NOTICE, hint: PRIVATE_HINT })
    expect(built.shown).toBeUndefined()
    expect(sources).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(peeked).toEqual([])
  })

  it('says the account works on sites when an Account is allowed in private windows, lists nothing and has no hint', async () => {
    const fixture = await walletFixture()
    const { summary, sources, read } = await summaryOf(fixture, { isPrivate: true, allowedInPrivate: true })
    expect((await summary.build({ account: refOf({ entryId: FIXTURE_ACCOUNT_ID, accountId: fixture.accountId }), network: 'sepolia' })).view).toEqual({ state: 'private', notice: PRIVATE_ALLOWED })
    expect(sources).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
  })

  it('does not read the address of an Account an installed provider keeps for private windows', async () => {
    const fixture = await walletFixture()
    const derived = vi.spyOn(fixture.account, 'accountGetKey')
    const { summary } = await summaryOf(fixture, { isPrivate: true, allowedInPrivate: true })
    await summary.build({})
    await summary.build({}, false)
    expect(derived).not.toHaveBeenCalled()
  })
})

describe('the account and its rows', () => {
  it('shows the main address of each chain, shortened for reading and whole for copying', async () => {
    const fixture = await walletFixture()
    const { summary } = await summaryOf(fixture)
    const built = await summary.build({})
    const view = ready(built.view)
    expect(view.account.label).toBe('Main account')
    expect(view.rows.map((row) => [row.chain, row.name])).toEqual([['ethereum', 'Ethereum'], ['bitcoin', 'Bitcoin'], ['nostr', 'Nostr']])
    expect(view.rows[0]).toMatchObject({ address: ETH_ADDRESS_0, short: '0x9858..da94' })
    expect(view.rows[1]).toMatchObject({ address: BTC_ADDRESS_0, short: 'bc1qcr..6fyu' })
    expect(view.rows[2]?.address.startsWith('npub1')).toBe(true)
    expect(view.rows[2]?.balance).toBeUndefined()
    expect(built.shown?.addresses).toEqual({ ethereum: ETH_ADDRESS_0, bitcoin: BTC_ADDRESS_0, nostr: view.rows[2]?.address })
  })

  it('keeps showing the main address after a site was given its address, and reads the balances of the main addresses', async () => {
    const fixture = await walletFixture()
    await fixture.service.siteAddress(SITE, 'ETH_0_1')
    const { summary, read } = await summaryOf(fixture)
    const view = ready((await summary.build({})).view)
    expect(view.rows[0]?.address).toBe(ETH_ADDRESS_0)
    expect(read.mock.calls[0]?.[0]).toMatchObject({ code: 'ETH_0_1', asset: 'ETH' })
    expect(read.mock.calls[0]?.[0].indexes).toEqual(mainIndexes(fixture.triage.state(), 'ETH_0_1'))
    expect(await read.mock.calls[0]?.[0].derive(0)).toMatchObject({ address: ETH_ADDRESS_0, path: "m/44'/60'/0'/0/0" })
  })

  it('lists every account that serves a wallet code, starts on the first and falls back to it for a name main does not list', async () => {
    const fixture = await walletFixture()
    const first = (await fixture.account.accountList())[0]
    if (first === undefined) throw new Error('the fixture has an account')
    const second = { ...first, id: 'second', label: 'Savings' }
    const both: AccountProvider = {
      ...fixture.account,
      accountList: async () => [first, second],
      getAccountDescriptor: async () => await fixture.account.getAccountDescriptor(first.id),
      accountGetKey: async (_id, request) => await fixture.account.accountGetKey(first.id, request)
    }
    const { summary } = await summaryOf(fixture, { accounts: [{ entryId: FIXTURE_ACCOUNT_ID, provider: both }] })
    const plain = ready((await summary.build({})).view)
    expect(plain.accounts.map((account) => account.label)).toEqual(['Main account', 'Savings'])
    expect(plain.account.label).toBe('Main account')
    const chosen = ready((await summary.build({ account: refOf({ entryId: FIXTURE_ACCOUNT_ID, accountId: 'second' }) })).view)
    expect(chosen.account.label).toBe('Savings')
    const unknown = ready((await summary.build({ account: refOf({ entryId: 'builtin:nothing', accountId: 'x' }) })).view)
    expect(unknown.account.label).toBe('Main account')
  })

  it('names an installed Account\'s account with the site it comes from, so no label passes for the built-in\'s', async () => {
    const fixture = await walletFixture()
    const first = (await fixture.account.accountList())[0]
    if (first === undefined) throw new Error('the fixture has an account')
    const installed = { ...first, id: 'second', label: 'Main acc', providerOrigin: 'https://keys.example' }
    const both: AccountProvider = {
      ...fixture.account,
      accountList: async () => [first, installed],
      getAccountDescriptor: async () => await fixture.account.getAccountDescriptor(first.id),
      accountGetKey: async (_id, request) => await fixture.account.accountGetKey(first.id, request)
    }
    const { summary } = await summaryOf(fixture, { accounts: [{ entryId: FIXTURE_ACCOUNT_ID, provider: both }] })
    const view = ready((await summary.build({ account: refOf({ entryId: FIXTURE_ACCOUNT_ID, accountId: 'second' }) })).view)
    expect(view.accounts.map((account) => account.label)).toEqual(['Main account', 'Main acc from keys.example'])
    expect(view.account.label).toBe('Main acc from keys.example')
  })

  it('never lists the vault of saved passwords as an account: no wallet code places it', async () => {
    const fixture = await walletFixture()
    const vaultKey: AccountDescriptor = { algorithm: { mode: 'symmetric', scheme: 'os-keyring', capabilities: ['password-entry'] }, key: { keyList: [], held: 'here' }, context: { maxPayloadSize: 1024 } }
    const withVault = (real: TriageSources): TriageSources => {
      const row = real.entries.find((entry) => entry.id === FIXTURE_ACCOUNT_ID)
      if (row === undefined) throw new Error('the fixture registers the built-in Account')
      const summary = real.accounts[0]?.summary
      if (summary === undefined) throw new Error('the fixture has an account')
      const offer: AccountOffer = { entryId: 'builtin:vault', summary: { ...summary, id: 'vault', label: 'Saved passwords', backedUp: true }, descriptors: [vaultKey] }
      return { ...real, entries: [...real.entries, { ...row, id: 'builtin:vault' }], accounts: [...real.accounts, offer] }
    }
    const { summary, sources } = await summaryOf(fixture, { sources: withVault })
    const extended = withVault(await fixture.service.sources())
    for (const code of ['ETH_0_1', 'BTC_0_1', 'NOSTR_0_1']) {
      expect(compatibleAccounts(extended, code).map((found) => found.offer.entryId), code).toEqual([FIXTURE_ACCOUNT_ID])
    }
    const view = ready((await summary.build({ account: refOf({ entryId: 'builtin:vault', accountId: 'vault' }) })).view)
    expect(view.accounts.map((account) => account.label)).toEqual(['Main account'])
    expect(view.account.label).toBe('Main account')
    expect(sources).toHaveBeenCalled()
  })
})

describe('the states with no account to show', () => {
  const noAccounts = { accounts: [] }

  it('has no account to show when no Account is installed', async () => {
    const { summary } = await summaryOf(await walletFixture(), noAccounts)
    expect((await summary.build({})).view).toEqual({ state: 'no-account' })
  })
})

describe('the balances in the rows', () => {
  const verified = (units: bigint) => ({ state: 'ready' as const, units, badge: { kind: 'verified' as const } })

  it('starts the reads once, and only for a view that was asked for', async () => {
    const fixture = await walletFixture()
    const { summary, read } = await summaryOf(fixture)
    await summary.build({}, false)
    expect(read).not.toHaveBeenCalled()
    await summary.build({})
    expect(read.mock.calls.map(([query]) => [query.code, query.asset])).toEqual([['ETH_0_1', 'ETH'], ['BTC_0_1', 'BTC']])
  })

  it('starts no read when every balance is already known', async () => {
    const fixture = await walletFixture()
    const { summary, read } = await summaryOf(fixture, { snapshot: { ethereum: verified(0n), bitcoin: { state: 'none' }, prices: {} } })
    await summary.build({})
    expect(read).not.toHaveBeenCalled()
  })

  it('has no row for a coin no Crypto spells the address of', async () => {
    const fixture = await walletFixture()
    const { summary } = await summaryOf(fixture, { speller: (code) => code === 'BTC_0_1' ? undefined : testSpeller(code) })
    expect(ready((await summary.build({})).view).rows.map((row) => row.chain)).toEqual(['ethereum', 'nostr'])
  })

  it('asks after the node of the module that proves a coin\'s reads, and after none for a coin with no such module', async () => {
    const fixture = await walletFixture()
    const { summary, asked } = await summaryOf(fixture)
    await summary.build({})
    expect([...new Set(asked)]).toEqual(['ETH_NET_0_1'])
  })

  it('says verifying while the light client starts and reading while it is on', async () => {
    const fixture = await walletFixture()
    const starting = ready((await (await summaryOf(fixture, { ethNode: 'starting' })).summary.build({})).view)
    expect(starting.rows[0]?.balance).toEqual({ state: 'loading', words: 'verifying...' })
    expect(starting.rows[1]?.balance).toEqual({ state: 'loading', words: 'reading...' })
    const on = ready((await (await summaryOf(fixture, { ethNode: 'on' })).summary.build({})).view)
    expect(on.rows[0]?.balance).toEqual({ state: 'loading', words: 'reading...' })
  })

  it('keeps saying verifying for an Ethereum read that gave up while the light client still starts', async () => {
    const fixture = await walletFixture()
    const none: BalanceSnapshot = { ethereum: { state: 'none' }, bitcoin: { state: 'none' }, prices: {} }
    const view = ready((await (await summaryOf(fixture, { snapshot: none, ethNode: 'starting' })).summary.build({})).view)
    expect(view.rows[0]?.balance).toEqual({ state: 'loading', words: 'verifying...' })
    expect(view.rows[1]?.balance).toEqual({ state: 'unavailable' })
  })

  it('does not let a node that names itself verified read as the checked answer', async () => {
    const fixture = await walletFixture()
    const snapshot: BalanceSnapshot = {
      ethereum: { state: 'ready', units: 1n, badge: { kind: 'node', name: 'Verified node', level: 2 } },
      bitcoin: { state: 'ready', units: 1n, badge: { kind: 'node', name: 'VERIFIED (Esplora)', level: null } },
      prices: {}
    }
    const view = ready((await (await summaryOf(fixture, { snapshot })).summary.build({})).view)
    expect(view.rows[0]?.balance).toMatchObject({ badge: { kind: 'node', label: 'Your Ethereum node L2' } })
    expect(view.rows[1]?.balance).toMatchObject({ badge: { kind: 'node', label: 'Your Bitcoin node, not rated' } })
  })

  it('links to Settings when the node is off and nothing else answers, and says unavailable for a chain that cannot be read', async () => {
    const fixture = await walletFixture()
    const none: BalanceSnapshot = { ethereum: { state: 'none' }, bitcoin: { state: 'none' }, prices: {} }
    const off = ready((await (await summaryOf(fixture, { snapshot: none, ethNode: 'off' })).summary.build({})).view)
    expect(off.rows[0]?.balance).toEqual({ state: 'node-off' })
    expect(off.rows[1]?.balance).toEqual({ state: 'unavailable' })
    const on = ready((await (await summaryOf(fixture, { snapshot: none, ethNode: 'on' })).summary.build({})).view)
    expect(on.rows[0]?.balance).toEqual({ state: 'unavailable' })
  })

  it('shows the amount, the dollars from the price and the verified mark of the node that proved it', async () => {
    const fixture = await walletFixture()
    const snapshot: BalanceSnapshot = {
      ethereum: verified(512_000_000_000_000_000n),
      bitcoin: { state: 'ready', units: 1_030_000n, badge: { kind: 'node', name: 'mempool.space (Esplora)', level: 1 } },
      prices: { ethereum: '2996.5', bitcoin: '67300' }
    }
    const view = ready((await (await summaryOf(fixture, { snapshot })).summary.build({})).view)
    expect(view.rows[0]?.balance).toEqual({ state: 'ready', amount: '0.512', unit: 'ETH', fiat: 'about 1,534.20 USD', badge: { kind: 'verified' } })
    expect(view.rows[1]?.balance).toEqual({ state: 'ready', amount: '0.0103', unit: 'BTC', fiat: 'about 693.19 USD', badge: { kind: 'node', label: 'mempool.space L1' } })
  })

  it('says a node that is not rated is not rated and never calls its answer verified', async () => {
    const fixture = await walletFixture()
    const snapshot: BalanceSnapshot = {
      ethereum: { state: 'ready', units: 1n, badge: { kind: 'node', name: 'Own node', level: null } },
      bitcoin: { state: 'pending' },
      prices: {}
    }
    const view = ready((await (await summaryOf(fixture, { snapshot })).summary.build({})).view)
    expect(view.rows[0]?.balance).toMatchObject({ badge: { kind: 'node', label: 'Own node, not rated' } })
  })

  it('prices nothing on a test network, with a price known, and reads the network that was chosen', async () => {
    const fixture = await walletFixture()
    const snapshot: BalanceSnapshot = { ethereum: verified(2_000_000_000_000_000_000n), bitcoin: { state: 'none' }, prices: { ethereum: '3000', bitcoin: '67300' } }
    const { summary, peeked } = await summaryOf(fixture, { snapshot, testnets: true })
    const test = ready((await summary.build({ network: 'sepolia' })).view)
    expect(test.network).toBe('sepolia')
    expect(test.rows[0]?.balance).toMatchObject({ state: 'ready', amount: '2', unit: 'ETH' })
    expect(test.rows[0]?.balance).not.toHaveProperty('fiat')
    expect(peeked.slice(-2).map((query) => query.asset)).toEqual(['ETH@sepolia', 'BTC'])
    const main = ready((await summary.build({ network: 'mainnet' })).view)
    expect(main.rows[0]?.balance).toMatchObject({ fiat: 'about 6,000.00 USD' })
  })

  it('offers the networks only while test networks are on, and falls back to mainnet for one it was not offered', async () => {
    const fixture = await walletFixture()
    const off = await (await summaryOf(fixture, { testnets: false })).summary.build({ network: 'hoodi' })
    expect(ready(off.view).network).toBe('mainnet')
    expect(ready(off.view).networks).toBeUndefined()
    expect(off.shown?.networks).toEqual(['mainnet'])
    const on = await (await summaryOf(fixture, { testnets: true })).summary.build({ network: 'hoodi' })
    expect(ready(on.view).network).toBe('hoodi')
    expect(ready(on.view).networks).toEqual([
      { id: 'mainnet', label: 'Mainnet', title: 'Ethereum Mainnet' }, { id: 'sepolia', label: 'Sepolia', title: 'Ethereum Sepolia' }, { id: 'hoodi', label: 'Hoodi', title: 'Ethereum Hoodi' }
    ])
    expect(on.shown?.networks).toEqual(['mainnet', 'sepolia', 'hoodi'])
    expect(ready((await (await summaryOf(fixture, { testnets: true })).summary.build({ network: 'goerli' })).view).network).toBe('mainnet')
  })
})

describe('a coin that is not there', () => {
  it('draws no amount and reads nothing for a code no Crypto declares a coin of', async () => {
    const fixture = await walletFixture()
    const { summary, read, peeked } = await summaryOf(fixture, { assets: [] })
    const view = ready((await summary.build({})).view)
    expect(view.rows.map((row) => row.balance)).toEqual([undefined, undefined, undefined])
    expect(read).not.toHaveBeenCalled()
    expect(peeked).toEqual([])
  })
})

describe('the backup line', () => {
  const holding: BalanceSnapshot = { ethereum: { state: 'ready', units: 1n, badge: { kind: 'verified' } }, bitcoin: { state: 'none' }, prices: {} }

  async function withBackup (fixture: WalletFixture, backedUp: boolean, snapshot: BalanceSnapshot) {
    const listed = await fixture.account.accountList()
    const provider: AccountProvider = { ...fixture.account, accountList: async () => listed.map((account) => ({ ...account, backedUp })) }
    return (await summaryOf(fixture, { snapshot, accounts: [{ entryId: FIXTURE_ACCOUNT_ID, provider }] })).summary
  }

  it('shows while the account is not backed up and holds coins', async () => {
    const fixture = await walletFixture()
    expect(ready((await (await withBackup(fixture, false, holding)).build({})).view).backup).toBe(true)
  })

  it('stays away when the account is backed up, holds nothing or could not be read', async () => {
    const fixture = await walletFixture()
    expect(ready((await (await withBackup(fixture, true, holding)).build({})).view).backup).toBe(false)
    const empty: BalanceSnapshot = { ethereum: { state: 'ready', units: 0n, badge: { kind: 'verified' } }, bitcoin: { state: 'none' }, prices: {} }
    expect(ready((await (await withBackup(fixture, false, empty)).build({})).view).backup).toBe(false)
    expect(ready((await (await withBackup(fixture, false, PENDING)).build({})).view).backup).toBe(false)
  })
})

describe('recent activity', () => {
  const entry = (at: number, extra: Partial<Parameters<WalletFixture['log']['append']>[0]> = {}) => ({
    at, principal: SITE, accountEntryId: FIXTURE_ACCOUNT_ID, accountId: 'x', kind: 'sign' as const, operation: 'eth-transaction', scheme: 'secp256k1', path: 'm/44\'/60\'/0\'/0/0', outcome: 'signed' as const, ...extra
  })

  it('says nothing was signed when the log has no line of the account', async () => {
    const fixture = await walletFixture()
    fixture.log.append(entry(NOW - 1000, { accountId: 'another' }))
    const view = ready((await (await summaryOf(fixture)).summary.build({})).view)
    expect(view.activity).toEqual([])
  })

  it('lists the five newest lines of the shown account with what was done, the site and how long ago', async () => {
    const fixture = await walletFixture()
    fixture.log.append(entry(NOW - 500_000, { accountId: fixture.accountId }))
    for (let at = 5; at >= 0; at -= 1) fixture.log.append(entry(NOW - 60_000 * (at + 2), { accountId: fixture.accountId, principal: 'https://uniswap.eth', outcome: at === 0 ? 'rejected' : 'signed' }))
    fixture.log.append(entry(NOW - 1000, { accountId: 'another' }))
    const view = ready((await (await summaryOf(fixture)).summary.build({})).view)
    expect(view.activity).toHaveLength(5)
    expect(view.activity[0]).toEqual({ text: 'Rejected a transaction', site: 'uniswap.eth', ago: '2 minutes ago', outcome: 'Rejected' })
    expect(view.activity[1]).toMatchObject({ text: 'Signed a transaction', ago: '3 minutes ago', outcome: 'Signed' })
  })

  it('names a message, a private message and a call it does not know in words', async () => {
    const fixture = await walletFixture()
    fixture.log.append(entry(NOW - 50_000, { accountId: fixture.accountId, operation: 'something-new' }))
    fixture.log.append(entry(NOW - 45_000, { accountId: fixture.accountId, kind: 'cipher', operation: 'decrypt', scheme: 'nip44' }))
    fixture.log.append(entry(NOW - 40_000, { accountId: fixture.accountId, kind: 'cipher', operation: 'encrypt', scheme: 'nip44' }))
    fixture.log.append(entry(NOW - 20_000, { accountId: fixture.accountId, operation: 'eth-personal-message', outcome: 'failed' }))
    const view = ready((await (await summaryOf(fixture)).summary.build({})).view)
    expect(view.activity.map((line) => line.text)).toEqual(['Could not sign a message', 'Encrypted a private message', 'Decrypted a private message', 'Signed something'])
    expect(view.activity[0]).toMatchObject({ ago: 'just now', outcome: 'Failed' })
  })

  it('shows a site name the log kept as text only, cut to a line', async () => {
    const fixture = await walletFixture()
    fixture.log.append(entry(NOW - 30_000, { accountId: fixture.accountId, principal: `https://${'a'.repeat(100)}.example` }))
    const view = ready((await (await summaryOf(fixture)).summary.build({})).view)
    expect([...(view.activity[0]?.site ?? '')].length).toBeLessThanOrEqual(60)
    expect(view.activity[0]?.site.endsWith('...')).toBe(true)
  })
})

describe('where a button leads', () => {
  it('opens the wallet page, the Send view, and the Accounts list where an Account is set up and backed up, never a path built from an account id', async () => {
    const fixture = await walletFixture()
    const { summary } = await summaryOf(fixture)
    expect(summary.addressOf('wallet')).toBe('orivon://wallet')
    expect(summary.addressOf('send')).toBe('orivon://wallet/send')
    expect(summary.addressOf('accounts')).toBe('orivon://integrations/type/account')
  })
})
