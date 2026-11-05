import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { BIP84, ownAddress } from '../../../wallet/btc/tests/psbt-fixtures.js'
import { paymentsFreshBitcoin } from '../bitcoin-own-coins.js'
import { BTC_ADDRESS_0, walletFixture } from './wallet-fixture.js'

describe('a fresh Bitcoin address for a payment\'s refund', () => {
  it('is the next unused address of the list the payments are made from, with the path it is derived at, and never the same twice', async () => {
    const { service, triage } = await walletFixture()
    const fresh = paymentsFreshBitcoin(service)
    expect(await service.siteAddress(PAYMENTS_PRINCIPAL, 'BTC_0_1')).toMatchObject({ ok: true, address: { index: 0 } })
    const first = await fresh()
    const second = await fresh()
    expect(first).toEqual({ address: ownAddress(BIP84(1), 'p2wpkh'), path: BIP84(1) })
    expect(second).toEqual({ address: ownAddress(BIP84(2), 'p2wpkh'), path: BIP84(2) })
    expect(first?.address).not.toBe(BTC_ADDRESS_0)
    expect(triage.state().next).toEqual({ BTC_0_1: 3 })
  })

  it('is null when the wallet cannot name an address, and an index it had taken stays taken', async () => {
    const { service, triage } = await walletFixture()
    expect(await paymentsFreshBitcoin({ freshAddress: async () => ({ ok: false, reason: 'no-index' }), accountOf: service.accountOf })()).toBeNull()
    expect(triage.state().next).toEqual({})
    expect(await paymentsFreshBitcoin({ freshAddress: service.freshAddress, accountOf: () => undefined })()).toBeNull()
    expect(triage.state().next).toEqual({ BTC_0_1: 2 })
  })
})
