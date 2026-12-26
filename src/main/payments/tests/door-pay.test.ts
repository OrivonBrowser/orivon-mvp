import { describe, expect, it, vi } from 'vitest'
import type { CompatTools } from '../../../broker/transport/control-ctx.js'
import { validInvoice } from '../../../payments/tests/invoice-builder.js'
import { createDoorPay, orderOf } from '../door-pay.js'

const CODES = ['COIN_0_1']
const accept = { asset: { code: 'COIN_0_1', asset: 'COIN' }, amount: '0.5', to: 'payee' }
const order = (more: Record<string, unknown> = {}) => ({ unit: { symbol: 'COIN', decimals: 8 }, accepts: [accept], deadlineAt: 5, ...more }) as never
const invoice = validInvoice({ hash: new Uint8Array(32).fill(5), amountSats: 2_100 })
const lightning = (amount: string, more: Record<string, unknown> = {}) => order({ unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: { code: 'LN_0_1', asset: 'BTC' }, amount, to: invoice, lightning: invoice, ...more }] })

describe('the order a `pay` step builds', () => {
  it('is read into an offer and what planning needs, and carries the other members of a way to the sheet', () => {
    const read = orderOf(order({ accepts: [{ ...accept, other: 'x' }] }), CODES)
    expect(read?.offer).toEqual({ amount: { value: '0.5', unit: 'COIN', decimals: 8 }, accepts: [{ index: 0, asset: accept.asset, to: 'payee', other: 'x' }], deadlineAt: 5 })
    expect(read?.ask.accepts).toEqual([{ asset: accept.asset, amount: '0.5', until: 5 }])
  })

  it('takes no member that could name the index or the asset, and nothing that is not an order', () => {
    expect(orderOf(order({ accepts: [{ ...accept, index: 7 }] }), CODES)).toBeUndefined()
    const bad = [order({ accepts: [] }), order({ accepts: new Array(9).fill(accept) }), order({ accepts: [{ ...accept, amount: '-1' }] }), order({ accepts: [{ ...accept, to: '' }] }),
      order({ accepts: [{ ...accept, a: 'x', b: 'x', c: 'x', d: 'x' }] }), order({ unit: { symbol: 'COIN', decimals: 99 } }), order({ deadlineAt: 'soon' }), null as never]
    for (const each of bad) expect(orderOf(each, CODES)).toBeUndefined()
  })

  it('is one whose price is in the very asset each way pays', () => {
    expect(orderOf(order({ unit: { symbol: 'USD', decimals: 2 } }), CODES)).toBeUndefined()
    expect(orderOf(order({ accepts: [accept, { ...accept, asset: { code: 'COIN_0_1', asset: 'OTHER' } }] }), CODES)).toBeUndefined()
  })

  it('is one that pays the same by every way, however the amount is written', () => {
    expect(orderOf(order({ accepts: [accept, { ...accept, amount: '0.50' }] }), CODES)).toBeDefined()
    expect(orderOf(order({ accepts: [accept, { ...accept, amount: '5' }] }), CODES)).toBeUndefined()
    expect(orderOf(order({ accepts: [{ ...accept, amount: '0' }] }), CODES)).toBeUndefined()
    expect(orderOf(order({ accepts: [{ ...accept, amount: '0.000000001' }] }), CODES), 'finer than its own unit').toBeUndefined()
  })

  it('states the unit of a test network\'s asset without its network, as the stored payment reads it, and keeps the asset paid', () => {
    const asset = { code: 'ETH_0_1', asset: 'USDC@sepolia' }
    const test = (decimals: number) => orderOf(order({ unit: { symbol: 'USDC@sepolia', decimals }, accepts: [{ ...accept, asset }] }), ['ETH_0_1'])
    expect(test(6)?.offer.amount.unit).toBe('USDC')
    expect(test(6)?.ask.unit).toEqual({ symbol: 'USDC', decimals: 6 })
    expect(test(6)?.ask.accepts).toEqual([{ asset, amount: '0.5', until: 5 }])
    expect(test(2), 'the browser\'s own decimals of the unit').toBeUndefined()
  })

  it('counts a unit the browser lists in the browser\'s own decimals, which the person\'s limits are read in', () => {
    const codes = ['ETH_0_1']
    const ether = (decimals: number) => order({ unit: { symbol: 'ETH', decimals }, accepts: [{ ...accept, asset: { code: 'ETH_0_1', asset: 'ETH' } }] })
    expect(orderOf(ether(18), codes)).toBeDefined()
    expect(orderOf(ether(2), codes)).toBeUndefined()
  })

  it('pays only in the coins the door may name, and by Lightning only where it may name Bitcoin', () => {
    expect(orderOf(order(), ['NOSTR_0_1'])).toBeUndefined()
    expect(orderOf(lightning('0.000021'), ['BTC_0_1'])).toBeDefined()
    expect(orderOf(lightning('0.000021'), ['NOSTR_0_1'])).toBeUndefined()
    // The code an invoice is paid under is no coin of its own: an order cannot name it for another asset.
    expect(orderOf(order({ accepts: [{ asset: { code: 'LN_0_1', asset: 'COIN' }, amount: '0.000021', to: invoice }] }), ['BTC_0_1'])).toBeUndefined()
  })

  it('states the amount of the invoice it carries', () => {
    const codes = ['BTC_0_1']
    expect(orderOf(lightning('0.000001'), codes), 'less than the invoice asks').toBeUndefined()
    expect(orderOf(lightning('0.000021', { to: 'payee', lightning: 'payee' }), codes), 'a Lightning payment to no invoice').toBeUndefined()
    const other = validInvoice({ hash: new Uint8Array(32).fill(6), amountSats: 900_000 })
    expect(orderOf(lightning('0.000021', { lightning: other }), codes), 'a second invoice of another amount').toBeUndefined()
    const onChain = (beside: string) => order({ unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: { code: 'BTC_0_1', asset: 'BTC' }, amount: '0.000021', to: 'payee', lightning: beside }] })
    expect(orderOf(onChain(invoice), codes)).toBeDefined()
    expect(orderOf(onChain(other), codes), 'an invoice beside an address').toBeUndefined()
    // The same number of another coin's smallest parts is another price.
    expect(orderOf(order({ accepts: [{ ...accept, amount: '0.000021', lightning: invoice }] }), CODES), 'an invoice of another coin').toBeUndefined()
  })
})

describe('the payment', () => {
  const tools = { abandoned: new AbortController().signal, caller: { stillOn: () => true, id: {} }, payGrant: async () => ({}) } as unknown as CompatTools
  const by = (strike: (reason: string) => void = () => {}) => ({ name: 'Fixture Crypto', codes: CODES as never, strike })

  it('answers the receipt once paid, after waiting while the sheet asks, and tells the sheet who read the order', async () => {
    const answers = [{ status: 'asking' }, { status: 'paid', receipt: { accepted: 0 } }]
    const requests = { beginInternal: vi.fn(async () => ({ id: 'p' })), status: vi.fn(async () => answers.shift() as never) }
    const strike = vi.fn()
    expect(await createDoorPay(requests)('https://a.example', order(), tools, by(strike))).toEqual({ accepted: 0 })
    expect(requests.beginInternal).toHaveBeenCalledWith(expect.objectContaining({ origin: 'https://a.example', offer: expect.objectContaining({ amountBy: 'Fixture Crypto' }) }))
    expect(strike).not.toHaveBeenCalled()
  })

  it('rejects denied for a payment not made, and invalid for no order, without asking for one and counting it against the Crypto', async () => {
    const requests = { beginInternal: vi.fn(async () => ({ id: 'p' })), status: vi.fn(async () => ({ status: 'denied' }) as never) }
    const strike = vi.fn()
    await expect(createDoorPay(requests)('https://a.example', order(), tools, by(strike))).rejects.toMatchObject({ code: 'denied' })
    expect(strike).not.toHaveBeenCalled()
    requests.beginInternal.mockClear()
    await expect(createDoorPay(requests)('https://a.example', null, tools, by(strike))).rejects.toMatchObject({ code: 'invalid' })
    expect(strike).toHaveBeenCalledTimes(1)
    expect(requests.beginInternal).not.toHaveBeenCalled()
  })
})
