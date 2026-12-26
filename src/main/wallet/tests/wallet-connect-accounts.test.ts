// More than one Account can answer for a code: the question names them, draws each with where it is kept and the address it would
// give, and what is kept when it is answered is the Account the person was shown.
import { compressedPublicKey } from '../../../../test/support/recorded-coin-bytes.js'
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { describe, expect, it } from 'vitest'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { choiceFor, setSiteChoice } from '../../../wallet/address-groups.js'

import { addressText, shortAddress } from '../address-views.js'
import { createConnections } from '../connections.js'
import { createIntegrationAccount } from '../integration-account.js'
import { ACCOUNT_DESCRIPTORS } from '../../../packages/wallet/integration/declaration.js'
import { applyChoices } from '../site-choice.js'
import { createDoorAlso } from '../page-door-also.js'
import { createWalletConnect } from '../wallet-connect.js'
import { createWalletEvents } from '../wallet-events.js'
import { createWalletService } from '../wallet-service.js'
import { OTHER_SITE, SITE, walletFixture, testSpeller } from './wallet-fixture.js'
import { btcTestCryptoOffer } from './btc-package-support.js'
import { ethTestCryptoOffer } from './eth-package-support.js'
import { TEST_LISTS } from './wallet-lists.js'

const ORIGIN = 'https://acct.example'
const ENTRY = `${ORIGIN}#acct`
const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const ROWS = [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'ETH_0_1', group: 'sign' }]
const ASKED = { unlock: false, autoConnectOn: true }
const declaration: AccountIntegration = { type: 'account', id: 'acct', name: 'Savings', descriptors: ACCOUNT_DESCRIPTORS }

/** The fixture's wallet with a second, installed Account beside the built-in one. */
async function twoAccounts (label = 'Savings', order = 50) {
  const fixture = await walletFixture()
  const builtIn = fixture.integrations.entries().find((entry) => entry.id === FIXTURE_ACCOUNT_ID) as IntegrationEntry
  const row = { ...builtIn, id: ENTRY, principal: `integration:${ENTRY}`, builtIn: false, origin: ORIGIN, name: 'Savings', scope: 'browser', order, declaration, installedAt: 1 } as IntegrationEntry
  const account = createIntegrationAccount({
    entry: () => row,
    strike: () => {},
    call: async (fn) => {
      if (fn === 'accountList') return [{ id: 'one', type: 'test', label, createdAt: 5, backedUp: true, state: 'ready' }]
      if (fn === 'accountGetKey') return { ok: true, publicKey: compressedPublicKey(KEY) }
      return undefined
    }
  })
  const service = createWalletService({
    entries: () => [...fixture.integrations.entries(), row],
    accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }, { entryId: ENTRY, provider: account }],
    triage: fixture.triage,
    kindOf: () => undefined,
    events: createWalletEvents(),
    speller: testSpeller,
    installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS })
  })
  const connections = createConnections({ triage: fixture.triage, log: () => {} })
  const connect = createWalletConnect({ service, triage: fixture.triage, connections })
  const deps = { service, triage: fixture.triage }
  return { ...fixture, service, connections, connect, deps }
}

describe('the question when more than one Account could answer', () => {
  it('names each Account with where it is kept and the address it gives, the default first and selected', async () => {
    const { connect } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(offer?.accounts?.code).toBe('ETH_0_1')
    expect(offer?.accounts?.offers.map((choice) => [choice.label, choice.where])).toEqual([['Main account', 'this computer'], ['Savings', 'acct.example']])
    expect(offer?.accounts?.selected).toBe(offer?.accounts?.offers[0]?.id)
    expect(new Set(offer?.accounts?.offers.map((choice) => choice.address)).size).toBe(2)
    expect(offer?.lines).toEqual([])
    expect(offer?.lists).toBeUndefined()
  })

  it('still names an address a door adds, as that of the account picked', async () => {
    const { deps, connections } = await twoAccounts()
    const also = createDoorAlso()
    const connect = createWalletConnect({ ...deps, connections, also })
    also.note(SITE, 'ETH_0_1', 'Ethereum', [{ label: 'Ordinals address', address: 'bc1pexampleordinalsaddress' }])
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(offer?.accounts).toBeDefined()
    expect(offer?.lines).toEqual([expect.stringMatching(/^Ethereum.* also gives the Ordinals address of the account picked$/)])
  })

  it('names each account by a word of its own that is the same in every offer, and never by the Account\'s own id', async () => {
    const { connect } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    const ids = offer?.accounts?.offers.map((choice) => choice.id) ?? []
    expect(new Set(ids).size).toBe(2)
    for (const id of ids) expect(id).toMatch(/^a[0-9a-f]{16}$/)
    expect((await connect.offer(SITE, 'shop.example', ROWS, ASKED))?.accounts?.offers.map((choice) => choice.id)).toEqual(ids)
  })

  it('shows a label that passes for the browser\'s own name as the fallback, and still names the host', async () => {
    const { connect } = await twoAccounts('Main account (this computer)')
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(offer?.accounts?.offers[1]).toMatchObject({ label: 'Account', where: 'acct.example' })
  })

  it('offers no choice with one Account, or when the Account is switched off', async () => {
    const fixture = await walletFixture()
    const connect = createWalletConnect({ service: fixture.service, triage: fixture.triage, connections: createConnections({ triage: fixture.triage, log: () => {} }) })
    expect((await connect.offer(SITE, 'shop.example', ROWS, ASKED))?.accounts).toBeUndefined()
  })

  it('offers the default Account by the person\'s order, never by what was installed last', async () => {
    const { connect } = await twoAccounts('Savings', -1)
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(offer?.accounts?.offers.map((choice) => choice.where)).toEqual(['acct.example', 'this computer'])
    expect(offer?.accounts?.selected).toBe(offer?.accounts?.offers[0]?.id)
  })

  it('offers none when several codes are asked at once', async () => {
    const { connect } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', [...ROWS, { code: 'BTC_0_1', group: 'addresses' }], ASKED)
    expect(offer?.accounts).toBeUndefined()
  })
})

describe('what is kept when the Account was picked', () => {
  it('keeps the Account the person was shown, even the default, so a later reorder does not move the site\'s address', async () => {
    const { connect, triage } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false, account: offer.accounts?.offers[0]?.id ?? '' })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toMatchObject({ accountEntryId: FIXTURE_ACCOUNT_ID })
  })

  it('gives the site the address of the Account that was picked', async () => {
    const { connect, service, deps } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false, account: offer.accounts?.offers[1]?.id ?? '' })
    const given = await service.siteAddress(SITE, 'ETH_0_1')
    expect(given.ok && given.address.accountEntryId).toBe(ENTRY)
    const text = given.ok ? await addressText(deps, given.address) : null
    expect(text).not.toBeNull()
    expect(offer?.accounts?.offers[1]?.address).toBe(shortAddress(text ?? ''))
  })

  it('refuses an Account the offer did not hold, and keeps nothing', async () => {
    const { connect, triage, connections } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    await expect(offer?.settle('asked', { codes: ['ETH_0_1'], separate: false, account: 'a7' })).rejects.toThrow('not one that was offered')
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toBeUndefined()
    expect(connections.list()).toEqual([])
  })

  it('leaves the default when the question was answered without being drawn', async () => {
    const { connect, triage } = await twoAccounts()
    const offer = await connect.offer(SITE, 'shop.example', ROWS, { unlock: true, autoConnectOn: true })
    expect(offer?.silent).toBe(true)
    await offer?.settle('level-4', { codes: ['ETH_0_1'], separate: false })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toBeUndefined()
  })

  it('keeps each site its own choice', async () => {
    const { connect, service } = await twoAccounts()
    const first = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    await first?.settle('asked', { codes: ['ETH_0_1'], separate: false, account: first.accounts?.offers[1]?.id ?? '' })
    const given = await service.siteAddress(OTHER_SITE, 'ETH_0_1')
    expect(given.ok && given.address.accountEntryId).toBe(FIXTURE_ACCOUNT_ID)
  })

  it('drops the list the site holds when the Account picked cannot derive it, and keeps it when it can', async () => {
    const { deps, triage } = await twoAccounts()
    expect(await applyChoices(deps, SITE, new Map([['ETH_0_1', { listId: 'builtin:eth-ledger-live' }]]), 'x')).toBe('ok')
    expect(await applyChoices(deps, SITE, new Map([['ETH_0_1', { account: { entryId: ENTRY, accountId: 'one' } }]]), 'x')).toBe('ok')
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toMatchObject({ accountEntryId: ENTRY, accountId: 'one', listId: 'builtin:eth-ledger-live' })
  })

  it('refuses an Account that does not serve the code, an Account that is not there, and a request to drop a list', async () => {
    const { deps, triage } = await twoAccounts()
    expect(await applyChoices(deps, SITE, new Map([['ETH_0_1', { account: { entryId: ENTRY, accountId: 'missing' } }]]), 'x')).toBe('refused')
    expect(await applyChoices(deps, SITE, new Map([['ETH_0_1', { account: { entryId: 'https://nobody.example#x', accountId: 'one' } }]]), 'x')).toBe('refused')
    expect(await applyChoices(deps, SITE, new Map([['ETH_0_1', { dropList: true as const }]]), 'x')).toBe('refused')
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toBeUndefined()
  })
})

describe('a site whose chosen Account is not installed any more', () => {
  it('is offered the Accounts that are there, and asked rather than answered unasked', async () => {
    const { connect, triage } = await twoAccounts()
    expect(triage.edit((state) => setSiteChoice(state, { principal: SITE, code: 'ETH_0_1', groupId: 'main', accountEntryId: 'https://gone.example#acct', accountId: 'one' })).ok).toBe(true)
    const offer = await connect.offer(SITE, 'shop.example', ROWS, { unlock: true, autoConnectOn: true })
    expect(offer?.accounts?.offers).toHaveLength(2)
    expect(offer?.silent).toBe(false)
  })

  it('keeps that choice while the question is open or refused, and lets go of it once the person allows', async () => {
    const { connect, triage } = await twoAccounts()
    expect(triage.edit((state) => setSiteChoice(state, { principal: SITE, code: 'ETH_0_1', groupId: 'main', accountEntryId: 'https://gone.example#acct', accountId: 'one' })).ok).toBe(true)
    const offer = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    await offer?.settle('asked', { codes: [], separate: false })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')?.accountEntryId).toBe('https://gone.example#acct')
    await offer?.settle('asked', { codes: ['ETH_0_1'], separate: false })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')?.accountEntryId).not.toBe('https://gone.example#acct')
  })

  it('keeps the choice of an Account that is installed', async () => {
    const { connect, triage } = await twoAccounts()
    expect(triage.edit((state) => setSiteChoice(state, { principal: SITE, code: 'ETH_0_1', groupId: 'main', accountEntryId: ENTRY, accountId: 'one' })).ok).toBe(true)
    await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')?.accountEntryId).toBe(ENTRY)
  })
})
