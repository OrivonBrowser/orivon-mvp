import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import type { AccountProvider, CallScope } from '../../../wallet/account.js'
import { BIP84, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_ADDRESSES, MAX_OWN_INDEXES, allocateGroup, ownIndexesOf, takeUnusedIndex } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import { OWN_INDEX_LABEL, cryptoPanels } from '../address-table.js'
import { mainIndexes } from '../balances.js'
import { confirmedCoinsOf, paymentsBitcoinAddresses, paymentsFreshBitcoin, paymentsRefundIndexes, paymentsSpendableAddresses, paymentsSpendableBitcoin } from '../bitcoin-own-coins.js'
import { MNEMONIC_ACCOUNT_ID } from '../builtins.js'
import { BTC_ADDRESS_0, walletFixture } from './wallet-fixture.js'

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
    const gave = (reason: 'no-index' | 'too-many' | 'exhausted' | 'unwritable') => paymentsFreshBitcoin({ freshAddress: async () => ({ ok: false, reason }), accountOf: service.accountOf })(ACCEPT, NEVER_STOPPED)
    expect(await gave('too-many')).toEqual(refusedAs(`the wallet already keeps ${String(MAX_OWN_INDEXES)} addresses of its own for refunds, the most its balance reads`))
    expect(await gave('exhausted')).toEqual(refusedAs('the wallet has no unused address index left'))
    expect(await gave('unwritable')).toEqual(refusedAs('the wallet could not save the address it was giving, so it gave none'))
    expect(await gave('no-index')).toEqual(refusedAs('the wallet has no address index it can give'))
    expect(triage.state().next).toEqual({})
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, accountOf: () => undefined })(ACCEPT, NEVER_STOPPED)).toEqual(refusedAs('the Account that answers for Bitcoin is not available'))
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
    const mute = (key: unknown) => paymentsFreshBitcoin({ freshAddress: service.freshAddress, accountOf: (entryId) => { const real = service.accountOf(entryId); return real === undefined ? undefined : { ...real, accountGetKey: async () => key as never } } })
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
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, accountOf: watched })(ACCEPT, request.signal)).toMatchObject({ ok: true })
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
  const COIN = (sats: number) => ({ txid: 'ab'.repeat(32), index: 0, sats, height: 1 })

  it('is the confirmed coins of the receive address the wallet pays from, of its change address and of the address a refund took, and not those of another address', async () => {
    const { service } = await walletFixture()
    const refund = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    const asked: string[] = []
    const net = (origin: string) => origin === 'https://shop.example'
      ? async (fn: string, args: readonly unknown[]): Promise<unknown> => {
        asked.push(String(args[0]))
        const address = String(args[0])
        if (address === BTC_ADDRESS_0) return [COIN(40_000), { ...COIN(1_000), height: null }]
        if (refund.ok && address === refund.address) return [COIN(900_000)]
        return fn === 'getUTXOs' ? [COIN(7_000)] : []
      }
      : undefined
    const spendable = paymentsSpendableBitcoin(service, net)
    const found = await spendable('https://shop.example')
    expect(found?.units).toBe(947_000n)
    expect(found?.coins.map((coin) => coin.sats).sort((a, b) => b - a)).toEqual([900_000, 40_000, 7_000])
    expect(asked).toHaveLength(3)
    expect(refund.ok && asked.includes(refund.address)).toBe(true)
    expect(asked[0]).toBe(BTC_ADDRESS_0)
    expect(await spendable('https://other.example')).toBeUndefined()
  })

  it('lists the pair and then each refund address, the receive address first, and leaves the refund addresses out for a receive address that is not the one the payments are given', async () => {
    const { service } = await walletFixture()
    const first = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    const second = await paymentsFreshBitcoin(service)(ACCEPT, NEVER_STOPPED)
    if (!first.ok || !second.ok) throw new Error('no fresh address')
    const listed = await paymentsBitcoinAddresses(service)(BTC_ADDRESS_0)
    expect(listed).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), first.address, second.address])
    expect(await paymentsBitcoinAddresses(service)('bc1qother')).toEqual(['bc1qother'])
    expect(await paymentsSpendableAddresses(service)()).toEqual(listed)
  })

  it('leaves out an index a site holds of its own, even when the state lists it, and the indexes of an Account that is not the built-in one', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const held = triage.state().groups.find((group) => group.id === 'site')?.indexes['BTC_0_1']
    expect(held).toBe(MAX_ADDRESSES)
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: [held as number, 3] } } }))).toMatchObject({ ok: true })
    expect(service.ownIndexes('BTC_0_1')).toEqual([3])
    expect(paymentsRefundIndexes(service, { accountEntryId: MNEMONIC_ACCOUNT_ID })).toEqual([3])
    expect(paymentsRefundIndexes(service, { accountEntryId: 'https://accounts.example#hardware' })).toEqual([])
    expect(await paymentsBitcoinAddresses(service)(BTC_ADDRESS_0)).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), ownAddress(BIP84(3), 'p2wpkh')])
  })

  it('lists no address twice, and reads at most the pair and the most refund addresses a wallet keeps', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: [0, 1, 1] } } }))).toMatchObject({ ok: true })
    expect(await paymentsSpendableAddresses(service)()).toEqual([BTC_ADDRESS_0, ownAddress(BIP84(0, 1), 'p2wpkh'), ownAddress(BIP84(1), 'p2wpkh')])
    const names = Array.from({ length: 200 }, (_, at) => `addr${String(at)}`)
    const asked: string[] = []
    await confirmedCoinsOf(names, async (_fn, args) => { asked.push(String(args[0])); return [] })
    expect(asked).toHaveLength(MAX_OWN_INDEXES + 2)
    expect(asked[0]).toBe('addr0')
  })

  it('still holds the coins of the paying address when there are more refund addresses than the node\'s bucket allows reads of, a limited read being an address that holds nothing', async () => {
    const { service, triage } = await walletFixture()
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true })
    const indexes = Array.from({ length: 80 }, (_, at) => at + 1)
    expect(triage.edit((state) => ({ ok: true, state: { ...state, ownIndexes: { BTC_0_1: indexes } } }))).toMatchObject({ ok: true })
    // The bucket of a paying site on the node: 64 reads at once, and 8 more each second.
    let tokens = 64
    let asked = 0
    const net = () => async (_fn: string, args: readonly unknown[]): Promise<unknown> => {
      asked += 1
      if (tokens < 1) throw Object.assign(new Error('too many calls'), { code: 'limit' })
      tokens -= 1
      return args[0] === BTC_ADDRESS_0 ? [COIN(40_000)] : []
    }
    expect((await paymentsSpendableBitcoin(service, net)('https://shop.example'))?.units).toBe(40_000n)
    expect(asked).toBe(82)
  })

  it('is undefined when the wallet cannot name the addresses, and a failed read is not zero', async () => {
    const { service } = await walletFixture()
    const named = { siteAddress: async () => ({ ok: false, reason: 'no-account' }) as const, accountOf: service.accountOf, ownIndexes: service.ownIndexes }
    expect(await paymentsSpendableBitcoin(named, () => async () => [])('https://shop.example')).toBeUndefined()
    await expect(paymentsSpendableBitcoin(service, () => async () => { throw new Error('no node') })('https://shop.example')).rejects.toThrow('no node')
    expect(await confirmedCoinsOf(['x'], async () => 'not a list')).toEqual([])
  })
})
