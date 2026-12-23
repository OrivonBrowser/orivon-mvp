// An installed Account that is slow to answer its first list: the first offer for a question is made without it, the wallet says when the
// Account's list came in, and the next offer names it, with the accounts the person already saw named by the same words.
import { compressedPublicKey } from '../../../../test/support/recorded-coin-bytes.js'
import { FIXTURE_ACCOUNT_ID } from './test-account.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AccountIntegration } from '../../../contracts/index.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { choiceFor } from '../../../wallet/address-groups.js'

import { createConnections } from '../connections.js'
import { createInstalledAccounts, LIST_TTL_MS, LIST_WAIT_MS } from '../installed-accounts.js'
import { ACCOUNT_DESCRIPTORS } from '../../../packages/wallet/integration/declaration.js'
import { createWalletConnect } from '../wallet-connect.js'
import { createWalletEvents } from '../wallet-events.js'
import { createWalletService } from '../wallet-service.js'
import { SITE, walletFixture, testSpeller } from './wallet-fixture.js'
import { btcTestCryptoOffer } from './btc-package-support.js'
import { ethTestCryptoOffer } from './eth-package-support.js'
import { TEST_LISTS } from './wallet-lists.js'

const ORIGIN = 'https://acct.example'
const ENTRY = `${ORIGIN}#acct`
const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const ROWS = [{ code: 'ETH_0_1', group: 'addresses' }, { code: 'ETH_0_1', group: 'sign' }]
const ASKED = { unlock: false, autoConnectOn: true }
const declaration: AccountIntegration = { type: 'account', id: 'acct', name: 'Savings', descriptors: ACCOUNT_DESCRIPTORS }
const SAVINGS = [{ id: 'one', type: 'test', label: 'Savings', createdAt: 5, backedUp: true, state: 'ready' }]

afterEach(() => { vi.useRealTimers() })

/** The wallet with an installed Account whose first list is given when the test says; the offers are made by the real wallet over the real installed Accounts. */
async function slowAccount () {
  const fixture = await walletFixture()
  vi.useFakeTimers()
  const builtIn = fixture.integrations.entries().find((entry) => entry.id === FIXTURE_ACCOUNT_ID) as IntegrationEntry
  const row = { ...builtIn, id: ENTRY, principal: `integration:${ENTRY}`, builtIn: false, origin: ORIGIN, name: 'Savings', scope: 'browser', order: 50, state: 'on', declaration, declarationHash: 'hash-acct', installedAt: 1 } as IntegrationEntry
  let give: (() => void) | undefined
  let lists = 0
  let broken = false
  const installed = createInstalledAccounts({
    entries: () => [row],
    revocationOf: () => undefined,
    callFor: () => async (fn) => {
      if (fn === 'accountList') {
        lists += 1
        if (broken) throw new Error('the host is gone')
        await new Promise<void>((resolve) => { give = resolve })
        return SAVINGS
      }
      return fn === 'accountGetKey' ? { ok: true, publicKey: compressedPublicKey(KEY) } : undefined
    },
    strike: () => {}
  })
  const service = createWalletService({
    entries: () => [...fixture.integrations.entries(), row],
    accounts: () => [{ entryId: FIXTURE_ACCOUNT_ID, provider: fixture.account }, ...installed.sources()],
    triage: fixture.triage,
    kindOf: () => undefined,
    events: createWalletEvents(),
    speller: testSpeller,
    installed: async () => ({ cryptos: [ethTestCryptoOffer(), btcTestCryptoOffer()], lists: TEST_LISTS })
  })
  const connections = createConnections({ triage: fixture.triage, log: () => {} })
  const connect = createWalletConnect({ service, triage: fixture.triage, connections, accountsChanged: installed.follow, firstLists: { onTheirWay: installed.coldReadsOnTheirWay, end: installed.coldReadsEnd } })
  /** The offer an open question would be drawn from now: the clock runs on in small steps until the wallet has given it, since how soon it asks the Account for its list is not the test's to say. */
  const offerNow = async () => {
    let done = false
    const asking = connect.offer(SITE, 'shop.example', ROWS, ASKED).finally(() => { done = true })
    for (let step = 0; !done && step < LIST_WAIT_MS; step += 1) await vi.advanceTimersByTimeAsync(10)
    return await asking
  }
  return { ...fixture, connect, service, offerNow, breakList: (on: boolean) => { broken = on }, give: async () => { give?.(); await vi.advanceTimersByTimeAsync(0) }, listsRead: () => lists }
}

describe('an installed Account whose first list comes in after the question was asked', () => {
  it('is left out of the first offer, which asks for no more than the wait for a list, and is in the next', async () => {
    const { connect, offerNow, give, listsRead } = await slowAccount()
    const first = await offerNow()
    expect(first?.accounts).toBeUndefined()
    expect(first?.lists?.offers.length).toBeGreaterThan(1)
    expect(listsRead()).toBe(1)

    const heard = vi.fn()
    connect.onAccountsChange?.(heard)
    expect(heard).not.toHaveBeenCalled()
    await give()
    expect(heard).toHaveBeenCalledTimes(1)

    const next = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(next?.accounts?.offers.map((choice) => [choice.label, choice.where])).toEqual([['Main account', 'this computer'], ['Savings', 'acct.example']])
    expect(next?.accounts?.selected).toBe(next?.accounts?.offers[0]?.id)
    expect(next?.lists).toBeUndefined()
    expect(next?.lines).toEqual([])
  })

  it('is offered to the person under the same word the next time and settled as the Account the person was shown', async () => {
    const { connect, offerNow, give, triage } = await slowAccount()
    await offerNow()
    await give()
    const one = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    const again = await connect.offer(SITE, 'shop.example', ROWS, ASKED)
    expect(again?.accounts?.offers.map((choice) => choice.id)).toEqual(one?.accounts?.offers.map((choice) => choice.id))

    const picked = one?.accounts?.offers[1]?.id
    expect(picked).toBeDefined()
    await again?.settle('asked', { codes: ['ETH_0_1'], separate: false, ...(picked === undefined ? {} : { account: picked }) })
    expect(choiceFor(triage.state(), SITE, 'ETH_0_1')).toMatchObject({ accountEntryId: ENTRY, accountId: 'one' })
  })

  it('tells nothing for a list that never comes, and the offer stays the one without it', async () => {
    const { connect, offerNow } = await slowAccount()
    const heard = vi.fn()
    connect.onAccountsChange?.(heard)
    const first = await offerNow()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(heard).not.toHaveBeenCalled()
    expect(first?.accounts).toBeUndefined()
    expect((await offerNow())?.accounts).toBeUndefined()
  })

  it('says its first list is on its way until it is in, and the offer made then names the Account', async () => {
    const { connect, offerNow, give, service, triage } = await slowAccount()
    const bare = createWalletConnect({ service, triage, connections: createConnections({ triage, log: () => {} }) })
    expect(bare.firstListsEnd, 'a wallet built without the end of the first reads says nothing of them').toBeUndefined()

    await offerNow()
    const coming = connect.firstListsEnd?.()
    expect(coming, 'the first list was asked for and has not come').toBeDefined()
    let ended = false
    void coming?.then(() => { ended = true })
    await vi.advanceTimersByTimeAsync(0)
    expect(ended).toBe(false)

    await give()
    expect(ended).toBe(true)
    expect(connect.firstListsEnd?.(), 'the list is held now: nothing to wait for').toBeUndefined()
    expect((await connect.offer(SITE, 'shop.example', ROWS, ASKED))?.accounts?.offers.map((choice) => choice.label)).toEqual(['Main account', 'Savings'])
  })

  it('is never waited for once its first list failed, though a read made again is on its way', async () => {
    const { connect, offerNow, give, breakList, listsRead } = await slowAccount()
    breakList(true)
    await offerNow()
    expect(listsRead()).toBe(1)
    expect(connect.firstListsEnd?.(), 'the first list failed: nothing is waited for').toBeUndefined()

    breakList(false)
    await vi.advanceTimersByTimeAsync(LIST_TTL_MS)
    await offerNow()
    expect(listsRead(), 'the list is read again, and that read is on its way').toBe(2)
    expect(connect.firstListsEnd?.(), 'an Account that failed once never holds a question again, whatever it is doing now').toBeUndefined()

    await give()
    expect((await connect.offer(SITE, 'shop.example', ROWS, ASKED))?.accounts?.offers.map((choice) => choice.label)).toEqual(['Main account', 'Savings'])
  })
})
