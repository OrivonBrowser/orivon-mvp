import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { codeOf, ETH_ADDRESS_0, SITE, walletFixture } from './wallet-fixture.js'
import type { WalletFixture } from './wallet-fixture.js'

const word = (hex: string): string => hex.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const transfer = hexToBytes(`a9059cbb${word(PAYEE)}${word((25_000_000).toString(16))}`)
const payment = { to: TOKEN, data: transfer, nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

/** A payment's signature as main asks for it: through the internal door, for the site that is paid, on the tab that asked. */
const sign = async (fixture: WalletFixture, options: { onBehalfOf?: string, sender?: number } = {}): Promise<unknown> =>
  await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [payment], { onBehalfOf: SITE, ...options })

describe('a payment signing through the wallet', () => {
  it('signs for the main address and asks on the tab of the site it pays, naming that site and not the browser', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const signed = await sign(fixture, { sender: 4 }) as Uint8Array
    expect(signed.length).toBeGreaterThan(100)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    expect(fixture.sheets[0]?.spec.onBehalfOf).toBeUndefined()
    expect(JSON.stringify(fixture.sheets[0]?.spec.facts)).toContain('25 USDC')
    expect(fixture.log.recent()[0]).toMatchObject({ principal: PAYMENTS_PRINCIPAL, outcome: 'signed' })
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: SITE, sender: 4 })).toEqual([ETH_ADDRESS_0])
  })

  it('signs nothing without the person: Reject answers denied and the Account is not used', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'reject'
    fixture.newTab(4)
    expect(await codeOf(sign(fixture, { sender: 4 }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when no tab caused it, and never on the wallet\'s page', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sign(fixture))).toBe('closed')
    expect(await codeOf(sign(fixture, { sender: 99 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when the tab has left the paying site', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    tab.origin = 'https://elsewhere.example'
    expect(await codeOf(sign(fixture, { sender: 4 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
  })

  it('does not answer the payments name when a call merely carries it, through the page door', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [payment], { caller: PAYMENTS_PRINCIPAL, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [payment], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: SITE, sender: 4 }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { caller: PAYMENTS_PRINCIPAL, tab }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('refuses a transaction for another chain than the wallet reads, before any sheet', async () => {
    const fixture = await walletFixture()
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    expect(await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [{ ...payment, chainId: 11155111 }], { onBehalfOf: SITE, sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
  })
})
