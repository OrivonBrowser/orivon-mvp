// The line the send form shows for where a coin is paid from, over the whole wallet: the Account's own label and the address the payments are given, read without taking an index.
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { addressText } from '../address-views.js'
import { fromLineOf } from '../send-from.js'
import { BTC_ADDRESS_0, ETH_ADDRESS_0, walletFixture } from './wallet-fixture.js'

describe('the line a coin is paid from', () => {
  it('is the Account\'s label and the first address of the main group, for Ethereum and for Bitcoin, before any payment has taken an index', async () => {
    const { service, triage } = await walletFixture()
    expect(await fromLineOf({ service, triage }, 'ETH_0_1')).toEqual({ label: 'Main account', address: ETH_ADDRESS_0 })
    expect(await fromLineOf({ service, triage }, 'BTC_0_1')).toEqual({ label: 'Main account', address: BTC_ADDRESS_0 })
  })

  it('takes no index and keeps nothing: the wallet\'s state is as it was after every read', async () => {
    const { service, triage } = await walletFixture()
    const before = structuredClone(triage.state())
    await fromLineOf({ service, triage }, 'ETH_0_1')
    await fromLineOf({ service, triage }, 'BTC_0_1')
    expect(triage.state()).toEqual(before)
  })

  it('is the very address the payments are then given when they ask', async () => {
    const { service, triage } = await walletFixture()
    const line = await fromLineOf({ service, triage }, 'ETH_0_1')
    const given = await service.siteAddress(PAYMENTS_PRINCIPAL, 'ETH_0_1')
    if (!given.ok) throw new Error(given.reason)
    expect(line?.address).toBe(await addressText({ service, triage }, given.address))
    expect(await fromLineOf({ service, triage }, 'ETH_0_1')).toEqual(line)
  })

  it('is undefined for a code no Account answers for', async () => {
    const { service, triage } = await walletFixture()
    expect(await fromLineOf({ service, triage }, 'NOT_A_CODE_0_1')).toBeUndefined()
  })
})
