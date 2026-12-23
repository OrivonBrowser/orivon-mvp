import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { AccountProvider, CallScope } from '../../../wallet/account.js'
import { BIP84, ownAddress } from '../../../packages/coin-lib/btc/tests/psbt-fixtures.js'
import { MAX_ADDRESSES, MAX_OWN_INDEXES, allocateGroup, ownIndexesOf, takeUnusedIndex } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import { OWN_INDEX_LABEL, cryptoPanels } from '../address-table.js'
import { mainIndexes } from '../holdings.js'
import { paymentsFreshAddress } from '../fresh-address.js'
import { payingSource, spendingPlaces } from '../paying-source.js'
import type { SpendingPlaces } from '../paying-source.js'
import { mostOf, spendableAt } from '../../payments/holdings.js'
import type { Spendable } from '../../payments/holdings.js'
import { btcMoneyOver } from '../../../packages/wallet/btc/money/tests/held-coins.js'
import type { WalletService } from '../wallet-service.js'

import { BTC_ADDRESS_0, walletFixture } from './wallet-fixture.js'

const paymentsFreshBitcoin = (service: Parameters<typeof paymentsFreshAddress>[0]): ReturnType<typeof paymentsFreshAddress> => paymentsFreshAddress(service, 'BTC_0_1', 'Bitcoin')

const refusedAs = (reason: string): { ok: false, reason: string } => ({ ok: false, reason })
const ACCEPT = (_candidate?: unknown): undefined => undefined
const NEVER_STOPPED = new AbortController().signal

describe('a fresh Bitcoin address for a payment\'s refund', () => {
  it('is the next unused address of the list the payments are made from, with the path it is derived at, and never the same twice', async () => {
    const { service, triage } = await walletFixture()
    const fresh = async () => await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
    const first = await fresh()
    const second = await fresh()
    expect(first).toEqual({ ok: true, address: ownAddress(BIP84(1), 'p2wpkh'), path: BIP84(1) })
    expect(second).toEqual({ ok: true, address: ownAddress(BIP84(2), 'p2wpkh'), path: BIP84(2) })
    expect(first.ok && first.address).not.toBe(BTC_ADDRESS_0)
    expect(triage.state().next).toEqual({ BTC_0_1: 3 })
  })

  it('is read by the balance wherever its index lies, even past the main range a site\'s separate address leaves', async () => {
    const { service, triage } = await walletFixture()
    const fresh = async () => await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
    expect(triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const refund = await fresh()
    expect(refund).toEqual({ ok: true, address: ownAddress(BIP84(MAX_ADDRESSES + 1), 'p2wpkh'), path: BIP84(MAX_ADDRESSES + 1) })
    const read = mainIndexes(triage.state(), 'BTC_0_1')
    expect(read).toContain(MAX_ADDRESSES + 1)
    expect(read).not.toContain(MAX_ADDRESSES)
  })

  it('says why in its own words when the wallet gave none, and an Account that cannot answer takes no index', async () => {
    const { service, triage } = await walletFixture()
    const gave = (reason: 'no-index' | 'too-many' | 'exhausted' | 'unwritable') => paymentsFreshBitcoin({ freshAddress: async () => ({ ok: false, reason }), speller: () => undefined, accountOf: service.accountOf })(ACCEPT, NEVER_STOPPED)
    expect(await gave('too-many')).toEqual(refusedAs(`the wallet already keeps ${String(MAX_OWN_INDEXES)} addresses of its own for refunds, the most its balance reads`))
    expect(await gave('exhausted')).toEqual(refusedAs('the wallet has no unused address index left'))
    expect(await gave('unwritable')).toEqual(refusedAs('the wallet could not save the address it was giving, so it gave none'))
    expect(await gave('no-index')).toEqual(refusedAs('the wallet has no address index it can give'))
    expect(triage.state().next).toEqual({})
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, speller: service.speller, accountOf: () => undefined })(ACCEPT, NEVER_STOPPED)).toEqual(refusedAs('the Account that answers for Bitcoin is not available'))
    expect(triage.state().next).toEqual({ BTC_0_1: 1 })
  })

  it('keeps the cap and an unwritable state apart from every other reason, from the service itself', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    for (let taken = 0; taken < MAX_OWN_INDEXES; taken++) expect(await service.freshAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(await service.freshAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toEqual({ ok: false, reason: 'too-many' })
    const spent = takeUnusedIndex({ ...triage.state(), next: { BTC_0_1: 2 ** 31 } }, 'BTC_0_1')
    expect(spent).toEqual({ ok: false, reason: 'exhausted' })
  })
})

describe('an index is taken last, once the address is made and judged', () => {
  const taken = (triage: { state: () => TriageState }): readonly number[] => ownIndexesOf(triage.state(), 'BTC_0_1')

  it('is not taken for an address the caller cannot use, however often it is asked: the cap is not used up by a failure that repeats', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const before = triage.state().next
    for (let tries = 0; tries < MAX_OWN_INDEXES + 5; tries++) expect(await paymentsFreshBitcoin(service)(() => 'the swap cannot use it', NEVER_STOPPED)).toEqual(refusedAs('the swap cannot use it'))
    expect(triage.state().next).toEqual(before)
    expect(taken(triage)).toEqual([])
    expect(await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)).toMatchObject({ ok: true, path: BIP84(1) })
  })

  it('is not taken when the Account will not give the key, or the address cannot be spelled', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const mute = (key: unknown) => paymentsFreshBitcoin({ freshAddress: service.freshAddress, speller: service.speller, accountOf: (entryId) => { const real = service.accountOf(entryId); return real === undefined ? undefined : { ...real, accountGetKey: async () => key as never } } })
    expect(await mute({ ok: false, reason: 'locked' })(ACCEPT, NEVER_STOPPED)).toEqual(refusedAs('the Account would not give the key of the new address'))
    expect(await mute({ ok: true, publicKey: new Uint8Array(3) })(ACCEPT, NEVER_STOPPED)).toEqual(refusedAs('the new address could not be spelled'))
    expect(taken(triage)).toEqual([])
    expect(triage.state().next).toEqual({ BTC_0_1: 1 })
  })

  it('asks the Account for the key of the new address under the signal of the request that wants it, so giving up ends the question', async () => {
    const { service } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const scopes: Array<CallScope | undefined> = []
    const watched = (entryId: string): AccountProvider | undefined => {
      const real = service.accountOf(entryId)
      return real === undefined ? undefined : { ...real, accountGetKey: async (id, request, scope) => { scopes.push(scope); return await real.accountGetKey(id, request, scope) } }
    }
    const request = new AbortController()
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, speller: service.speller, accountOf: watched })(ACCEPT, request.signal)).toMatchObject({ ok: true })
    expect(scopes.length).toBeGreaterThan(0)
    expect(scopes.every((scope) => scope?.signal === request.signal)).toBe(true)
  })

  it('is not taken once the signal has fired, as when the caller gave up before the wallet answered', async () => {
    const { service, triage } = await walletFixture()
    const stopped = new AbortController()
    const asked = await paymentsFreshBitcoin(service)((candidate) => { stopped.abort(); return ACCEPT(candidate) }, stopped.signal)
    expect(asked).toEqual(refusedAs('the wallet was asked to stop before it kept the address'))
    expect(taken(triage)).toEqual([])
  })

  it('is taken at the index the address was made for, and made again when the counter ran on meanwhile', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    let rival = 1
    const accepted: string[] = []
    const answer = await paymentsFreshBitcoin(service)((candidate) => {
      accepted.push(candidate.path)
      if (rival-- > 0) expect(triage.edit((state) => takeUnusedIndex(state, 'BTC_0_1'))).toMatchObject({ ok: true })
      return undefined
    }, NEVER_STOPPED)
    expect(accepted).toEqual([BIP84(1), BIP84(2)])
    expect(answer).toEqual({ ok: true, address: ownAddress(BIP84(2), 'p2wpkh'), path: BIP84(2) })
    expect(taken(triage)).toEqual([1, 2])
  })

  it('never answers with the address of an earlier attempt when the next attempt\'s proof fails after the counter ran on', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const judged: string[] = []
    const answer = await paymentsFreshBitcoin(service)((candidate) => {
      judged.push(candidate.path)
      if (judged.length === 1) {
        expect(triage.edit((state) => takeUnusedIndex(state, 'BTC_0_1'))).toMatchObject({ ok: true })
        return undefined
      }
      throw new Error('the check broke')
    }, NEVER_STOPPED)
    expect(judged).toEqual([BIP84(1), BIP84(2)])
    expect(answer).toEqual(refusedAs('the new address could not be derived'))
    expect(taken(triage)).toEqual([1])
  })

  it('gives up with its own words when the counter runs on under it every time, and keeps nothing for itself', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const answer = await paymentsFreshBitcoin(service)(() => {
      expect(triage.edit((state) => takeUnusedIndex(state, 'BTC_0_1'))).toMatchObject({ ok: true })
      return undefined
    }, NEVER_STOPPED)
    expect(answer).toEqual(refusedAs('the wallet\'s next address index was taken by another address each time it tried'))
    expect(taken(triage)).toEqual([1, 2, 3])
  })
})

describe('the Addresses view', () => {
  it('labels an index taken for a refund, and the row of a group that holds an index keeps the group\'s label', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(await service.freshAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 1 } })
    const panels = await cryptoPanels({ service, triage })
    const bitcoin = panels.find((panel) => panel.code === 'BTC_0_1')
    expect(bitcoin?.labels).toEqual({ 0: 'Main', 1: OWN_INDEX_LABEL })
  })
})

describe('what a payment can spend of the Bitcoin the person holds', () => {
  type Net = (fn: string, args: readonly unknown[]) => Promise<unknown>
  const COIN = (sats: number, txid = 'ab') => ({ txid: txid.repeat(32), index: 0, sats, height: 1 })
  const NONE: Net = async () => await Promise.resolve([])

  async function placesOf (service: Pick<WalletService, 'siteAddress' | 'accountOf' | 'ownIndexes' | 'speller'>, net: Net = NONE): Promise<SpendingPlaces | null> {
    const source = await payingSource(service, 'BTC_0_1', async () => await Promise.resolve(BTC_ADDRESS_0), NEVER_STOPPED)
    const speller = service.speller('BTC_0_1')
    return source === null || speller === undefined ? null : await spendingPlaces(source, 'BTC', btcMoneyOver(net), speller)
  }
  const spendable = async (service: WalletService, net: Net): Promise<Spendable | undefined> => {
    const places = await placesOf(service, net)
    return places === null ? undefined : await spendableAt(btcMoneyOver(net), places, 'BTC', NEVER_STOPPED)
  }
  const every = async (service: WalletService): Promise<readonly string[] | undefined> => (await placesOf(service))?.every.map((place) => place.address)

  it('is the confirmed coins of the receive address the wallet pays from, of its change address and of the address a refund took, and not those of another address', async () => {
    const { service } = await walletFixture()
    const refund = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    if (!refund.ok) throw new Error('no fresh address')
    const asked = new Set<string>()
    const net: Net = async (fn, args) => {
      if (fn !== 'getUTXOs') return await Promise.resolve({ fast: 10 })
      const address = String(args[0])
      asked.add(address)
      if (address === BTC_ADDRESS_0) return [COIN(40_000), { ...COIN(1_000, 'ac'), height: null }]
      return address === refund.address ? [COIN(900_000, 'ad')] : [COIN(7_000, 'ae')]
    }
    const found = await spendable(service, net)
    expect(found?.units).toBe(947_000n)
    expect([...asked]).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), refund.address])
    // What one payment of them all carries: 11 virtual bytes of frame, 43 of the largest payee and 68 for each of three inputs, at 10 satoshis each.
    expect(found === undefined ? undefined : await mostOf(btcMoneyOver(net), { asset: { code: 'BTC_0_1', asset: 'BTC' }, sources: found.sources, feeRate: 10 })).toBe(947_000n - (11n + 43n + 3n * 68n) * 10n)
  })

  it('lies at the pair and then each refund address, the receive address first', async () => {
    const { service } = await walletFixture()
    const first = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    const second = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    if (!first.ok || !second.ok) throw new Error('no fresh address')
    const places = await placesOf(service)
    expect(places?.paying.map((place) => place.address)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh')])
    expect(places?.every.map((place) => place.address)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), first.address, second.address])
  })

  it('leaves out an index a site holds of its own, even when the state lists it, and the indexes of an Account that is not the built-in one', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const held = triage.state().groups.find((group) => group.id === 'site')?.indexes['BTC_0_1']
    expect(held).toBe(MAX_ADDRESSES)
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: [held as number, 3] } } }))).toMatchObject({ ok: true })
    expect(service.ownIndexes('BTC_0_1')).toEqual([3])
    expect(await every(service)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), ownAddress(BIP84(3), 'p2wpkh')])
  })

  it('lists no address twice, and the most places a wallet keeps fit in one question', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: [0, 1, 1] } } }))).toMatchObject({ ok: true })
    expect(await every(service)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), ownAddress(BIP84(1), 'p2wpkh')])
    const most = Array.from({ length: MAX_OWN_INDEXES + 2 }, (_, at) => ({ path: 'm', address: `addr${String(at)}` }))
    expect(await btcMoneyOver(NONE).holdings(most, ['BTC'])).toMatchObject({ ok: true })
  })

  it('still holds the coins of the paying address when there are more refund addresses than the node\'s bucket allows reads of, and is then asked of the paying places alone', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const indexes = Array.from({ length: 80 }, (_, at) => at + 1)
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: indexes } } }))).toMatchObject({ ok: true })
    // The bucket of a paying site on the node: 64 reads at once, and 8 more each second.
    let tokens = 64
    const net: Net = async (_fn, args) => {
      if (tokens < 1) throw Object.assign(new Error('too many calls'), { code: 'limit' })
      tokens -= 1
      return await Promise.resolve(args[0] === BTC_ADDRESS_0 ? [COIN(40_000)] : [])
    }
    const found = await spendable(service, net)
    expect(found?.units).toBe(40_000n)
    expect(found?.sources.map((source) => source.address)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh')])
  })

  it('is undefined when the wallet cannot name the addresses, and a failed read is not zero', async () => {
    const { service } = await walletFixture()
    const named = { siteAddress: async () => ({ ok: false, reason: 'no-account' }) as const, accountOf: service.accountOf, ownIndexes: service.ownIndexes, speller: service.speller }
    expect(await placesOf(named)).toBeNull()
    expect(await placesOf({ ...named, siteAddress: service.siteAddress, speller: () => ({ addressFromKey: async () => null }) })).toBeNull()
    expect(await spendable(service, async () => { throw new Error('no node') })).toBeUndefined()
    expect(await spendable(service, async () => await Promise.resolve('not a list'))).toBeUndefined()
  })
})
