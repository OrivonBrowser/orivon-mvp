import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { BIP84, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { MAX_ADDRESSES, MAX_OWN_INDEXES, allocateGroup, takeUnusedIndex } from '../../../wallet/address-groups.js'
import { OWN_INDEX_LABEL, cryptoPanels } from '../address-table.js'
import { mainIndexes } from '../balances.js'
import { confirmedCoinsOf, paymentsFreshBitcoin, paymentsSpendableBitcoin } from '../bitcoin-own-coins.js'
import { BTC_ADDRESS_0, walletFixture } from './wallet-fixture.js'

const refusedAs = (reason: string): { ok: false, reason: string } => ({ ok: false, reason })

describe('a fresh Bitcoin address for a payment\'s refund', () => {
  it('is the next unused address of the list the payments are made from, with the path it is derived at, and never the same twice', async () => {
    const { service, triage } = await walletFixture()
    const fresh = paymentsFreshBitcoin(service)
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
    const fresh = paymentsFreshBitcoin(service)
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
    expect(triage.edit((state) => allocateGroup(state, { id: 'site', label: 'site', codes: ['BTC_0_1'] }))).toMatchObject({ ok: true })
    const refund = await fresh()
    expect(refund).toEqual({ ok: true, address: ownAddress(BIP84(MAX_ADDRESSES + 1), 'p2wpkh'), path: BIP84(MAX_ADDRESSES + 1) })
    const read = mainIndexes(triage.state(), 'BTC_0_1')
    expect(read).toContain(MAX_ADDRESSES + 1)
    expect(read).not.toContain(MAX_ADDRESSES)
  })

  it('says why in its own words when the wallet gave none, and an index it had taken stays taken', async () => {
    const { service, triage } = await walletFixture()
    const gave = (reason: 'no-index' | 'too-many' | 'exhausted' | 'unwritable') => paymentsFreshBitcoin({ freshAddress: async () => ({ ok: false, reason }), accountOf: service.accountOf })()
    expect(await gave('too-many')).toEqual(refusedAs(`the wallet already keeps ${String(MAX_OWN_INDEXES)} addresses of its own for refunds, the most its balance reads`))
    expect(await gave('exhausted')).toEqual(refusedAs('the wallet has no unused address index left'))
    expect(await gave('unwritable')).toEqual(refusedAs('the wallet could not save the address it was giving, so it gave none'))
    expect(await gave('no-index')).toEqual(refusedAs('the wallet has no address index it can give'))
    expect(triage.state().next).toEqual({})
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, accountOf: () => undefined })()).toEqual(refusedAs('the Account that answers for Bitcoin is not available'))
    expect(triage.state().next).toEqual({ BTC_0_1: 2 })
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

  it('is the confirmed coins of the receive address the wallet pays from and of its change address, and not those of a refund\'s own address', async () => {
    const { service } = await walletFixture()
    const refund = await paymentsFreshBitcoin(service)()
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
    expect(await spendable('https://shop.example')).toBe(47_000n)
    expect(asked).toHaveLength(2)
    expect(refund.ok && asked.includes(refund.address)).toBe(false)
    expect(await spendable('https://other.example')).toBeUndefined()
  })

  it('is undefined when the wallet cannot name the addresses, and a failed read is not zero', async () => {
    const { service } = await walletFixture()
    expect(await paymentsSpendableBitcoin({ siteAddress: async () => ({ ok: false, reason: 'no-account' }), accountOf: service.accountOf }, () => async () => [])('https://shop.example')).toBeUndefined()
    await expect(paymentsSpendableBitcoin(service, () => async () => { throw new Error('no node') })('https://shop.example')).rejects.toThrow('no node')
    expect(await confirmedCoinsOf(['x'], async () => 'not a list')).toEqual([])
  })
})
