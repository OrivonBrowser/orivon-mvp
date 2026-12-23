import { hexToBytes } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import { PAYMENTS_PRINCIPAL } from '../../../broker/policy/principal.js'
import { codeOf, ETH_ADDRESS_0, SITE, walletFixture } from './wallet-fixture.js'
import { fixtureCrypto } from './one-path-support.js'
import type { WalletFixture } from './wallet-fixture.js'

const word = (hex: string): string => hex.replace(/^0x/, '').padStart(64, '0')
const PAYEE = '0x2222222222222222222222222222222222222222'
const TOKEN = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48'
const transfer = hexToBytes(`a9059cbb${word(PAYEE)}${word((25_000_000).toString(16))}`)
const payment = { to: TOKEN, data: transfer, nonce: 7, gas: 70_000, maxFeePerGas: '0x6fc23ac00', maxPriorityFeePerGas: '0x3b9aca00', chainId: 1 }

/** A payment's signature as main asks for it: through the internal door, for the site that is paid, on the tab that asked. */
const sign = async (fixture: WalletFixture, options: { onBehalfOf?: string, sender?: number, background?: true } = {}): Promise<unknown> =>
  await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [payment], { onBehalfOf: SITE, ...options })

describe('a payment signing through the wallet', () => {
  it('signs for the main address and asks on the tab of the site it pays, naming that site and not the browser', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    const signed = await sign(fixture, { sender: 4 }) as Uint8Array
    expect(signed.length).toBeGreaterThan(100)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.contents).toBe(tab)
    expect(fixture.sheets[0]?.spec.asker).toMatchObject({ kind: 'site', origin: SITE })
    expect(fixture.sheets[0]?.spec.onBehalfOf).toBeUndefined()
    expect(JSON.stringify(fixture.sheets[0]?.spec.facts)).toContain('25 USDC')
    expect(fixture.log.recent()[0]).toMatchObject({ principal: SITE, outcome: 'signed' })
    expect(await fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'getAddresses', [], { onBehalfOf: SITE, sender: 4 })).toEqual([ETH_ADDRESS_0])
  })

  it('marks the sheet as the payment\'s own, which a site\'s request is not', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    await sign(fixture, { sender: 4 })
    await fixture.call('ETH_0_1', 'signTransaction', [payment], { tab: fixture.tabs.get(4) })
    expect(fixture.sheets.map((sheet) => sheet.ofPayment)).toEqual([true, false])
  })

  it('signs nothing without the person: Reject answers denied and the Account is not used', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'reject'
    fixture.newTab(4)
    expect(await codeOf(sign(fixture, { sender: 4 }))).toBe('denied')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when nothing says how to ask: no tab and no background mark, or a tab that is not one', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    expect(await codeOf(sign(fixture))).toBe('closed')
    expect(await codeOf(sign(fixture, { sender: 99 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks a background leg on the wallet\'s page, as the browser\'s own work naming the site it pays, and signs only on Confirm', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const signed = await sign(fixture, { background: true }) as Uint8Array
    expect(signed.length).toBeGreaterThan(100)
    expect(fixture.sheets).toHaveLength(1)
    expect(fixture.sheets[0]?.anchored).toEqual({ kind: 'internal' })
    expect(fixture.sheets[0]?.spec.asker).toEqual({ kind: 'internal', label: 'A payment in progress (shop.example)' })
    expect(JSON.stringify(fixture.sheets[0]?.spec.facts)).toContain('25 USDC')
    expect(fixture.log.recent()[0]).toMatchObject({ principal: SITE, outcome: 'signed' })
  })

  it('does not sign a background leg the person rejected or closed', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'reject'
    expect(await codeOf(sign(fixture, { background: true }))).toBe('denied')
    fixture.auto.answer = 'cancelled'
    expect(await codeOf(sign(fixture, { background: true }))).toBe('closed')
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('asks nowhere when the tab has left the paying site', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    tab.origin = 'https://elsewhere.example'
    expect(await codeOf(sign(fixture, { sender: 4 }))).toBe('closed')
    expect(fixture.sheets).toEqual([])
  })

  it('tells the Crypto a call is the browser\'s own only for the payments, never for a site\'s', async () => {
    const crypto = fixtureCrypto()
    const fixture = await walletFixture({ newPath: true, onePath: { clientFor: crypto.clientFor } })
    fixture.auto.answer = 'reject'
    const toldInternal = (): unknown[] => crypto.asked.filter((each) => each.fn === 'prepare').map((each) => (each.args[3] as { internal?: boolean }).internal)

    await codeOf(fixture.call('ETH_0_1', 'signTransaction', [payment], { tab: fixture.newTab(4) }))
    expect(toldInternal()).toEqual([undefined])

    await codeOf(sign(fixture))
    expect(toldInternal()).toEqual([undefined, true])
  })

  it('does not answer the payments name when a call merely carries it, through the page door', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    const tab = fixture.newTab(4)
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [payment], { caller: PAYMENTS_PRINCIPAL, tab }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'signTransaction', [payment], { caller: PAYMENTS_PRINCIPAL, onBehalfOf: SITE, sender: 4 }))).toBe('denied')
    expect(await codeOf(fixture.call('ETH_0_1', 'getAddresses', [], { caller: PAYMENTS_PRINCIPAL, tab }))).toBe('denied')
    expect(fixture.sheets).toEqual([])
    expect(fixture.operate).not.toHaveBeenCalled()
  })

  it('refuses a transaction for another chain than the wallet reads, before any sheet', async () => {
    const fixture = await walletFixture({ newPath: true })
    fixture.auto.answer = 'confirm'
    fixture.newTab(4)
    expect(await codeOf(fixture.router.callInternal(PAYMENTS_PRINCIPAL, 'ETH_0_1', 'signTransaction', [{ ...payment, chainId: 11155111 }], { onBehalfOf: SITE, sender: 4 }))).toBe('invalid')
    expect(fixture.sheets).toEqual([])
  })
})
