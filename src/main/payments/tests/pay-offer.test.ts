import { describe, expect, it } from 'vitest'
import type { PaymentAccept, PaymentRequest } from '../../../contracts/index.js'
import { validInvoice } from '../../../payments/tests/invoice-builder.js'
import { PAYEES } from './payees.js'
import { readOffer } from '../pay-offer.js'

const ETH_TO = '0x52908400098527886E0F7030069857D2E4169EE7'
const BTC_TO = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const NOW = 1_800_000_000_000
const HASH = new Uint8Array(32).map((_, i) => i + 1)

const usdc: PaymentAccept = { code: 'ETH_0_1', asset: 'USDC', to: ETH_TO }
const btc: PaymentAccept = { code: 'BTC_0_1', to: BTC_TO }
const request = (over: Partial<PaymentRequest> = {}): PaymentRequest => ({ amount: { value: '25.00', unit: 'USD' }, accepts: [usdc, btc], ...over })
const refusal = async (r: PaymentRequest): Promise<string | undefined> => { const read = await readOffer(r, NOW, PAYEES); return read.ok ? undefined : read.message }

describe('readOffer: the amount and the unit', () => {
  it.each([
    ['25.00', 'USD'], ['0.00021', 'BTC'], ['1', 'ETH'], ['0.000001', 'USDC'], ['10', 'EUR']
  ])('reads %s %s', async (value, unit) => {
    expect((await readOffer(request({ amount: { value, unit } }), NOW, PAYEES)).ok).toBe(true)
  })

  it.each([
    ['a unit the browser does not list', { value: '25', unit: 'GBP' }],
    ['a lower-case unit', { value: '25', unit: 'usd' }],
    ['a unit that names a prototype member', { value: '25', unit: 'constructor' }],
    ['a number spelt with an exponent', { value: '2e1', unit: 'USD' }],
    ['a sign', { value: '-1', unit: 'USD' }],
    ['a separator', { value: '1,000', unit: 'USD' }],
    ['zero', { value: '0.00', unit: 'USD' }],
    ['more places than the unit has', { value: '0.001', unit: 'USD' }],
    ['more places than a satoshi', { value: '0.000000001', unit: 'BTC' }],
    ['no digits', { value: '', unit: 'USD' }],
    ['a space', { value: ' 25', unit: 'USD' }]
  ])('refuses %s', async (_name, amount) => {
    expect(await refusal(request({ amount }))).toBeDefined()
  })
})

describe('readOffer: the ways to be paid', () => {
  it('reads up to eight and refuses more or none', async () => {
    expect((await readOffer(request({ accepts: Array.from({ length: 8 }, () => usdc) }), NOW, PAYEES)).ok).toBe(true)
    expect(await refusal(request({ accepts: Array.from({ length: 9 }, () => usdc) }))).toBeDefined()
    expect(await refusal(request({ accepts: [] }))).toBeDefined()
  })

  it.each([
    ['a code with no address form', { code: 'SOL_0_1', to: ETH_TO }],
    ['a card', { code: 'CARD_0_1', to: 'x' }],
    ['an Ethereum address of the wrong length', { code: 'ETH_0_1', to: '0x1234' }],
    ['an Ethereum address with a wrong checksum', { code: 'ETH_0_1', to: '0x52908400098527886E0F7030069857D2E4169ee7' }],
    ['a Bitcoin address of a test network', { code: 'BTC_0_1', to: 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx' }],
    ['an Ethereum address on a Bitcoin code', { code: 'BTC_0_1', to: ETH_TO }],
    ['a Bitcoin address on an Ethereum code', { code: 'ETH_0_1', to: BTC_TO }],
    ['a network the browser does not list', { code: 'ETH_0_1', to: ETH_TO, chain: 'ropsten' }],
    ['a network that names a prototype member', { code: 'ETH_0_1', to: ETH_TO, chain: 'constructor' }],
    ['a coin on the Bitcoin code that is not Bitcoin', { code: 'BTC_0_1', to: BTC_TO, asset: 'LTC' }],
    ['a Bitcoin test network', { code: 'BTC_0_1', to: BTC_TO, chain: 'testnet' }],
    ['an asset that is a contract address', { code: 'ETH_0_1', to: ETH_TO, asset: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' }],
    ['an invoice on an Ethereum code', { code: 'ETH_0_1', to: ETH_TO, lightning: 'lnbc1' }],
    ['an invoice that is not an invoice', { code: 'BTC_0_1', to: BTC_TO, lightning: 'lnbc1nonsense' }]
  ])('refuses %s', async (_name, accept) => {
    expect(await refusal(request({ accepts: [accept] }))).toBeDefined()
  })

  it('refuses the zero address as an Ethereum payee, for the coin and for a token, on any network, and when it is one of several ways to be paid', async () => {
    const zero = '0x0000000000000000000000000000000000000000'
    for (const accept of [
      { code: 'ETH_0_1', to: zero },
      { code: 'ETH_0_1', asset: 'ETH', to: zero },
      { code: 'ETH_0_1', asset: 'USDC', to: zero },
      { code: 'ETH_0_1', asset: 'USDC', to: zero, chain: 'sepolia' }
    ] satisfies PaymentAccept[]) {
      expect(await refusal(request({ accepts: [accept] })), JSON.stringify(accept)).toMatch(/the zero address as a payee/)
      expect(await refusal(request({ accepts: [btc, accept] })), JSON.stringify(accept)).toMatch(/the zero address as a payee/)
    }
    expect(await refusal(request({ accepts: [{ code: 'ETH_0_1', asset: 'USDC', to: `0x${'0'.repeat(39)}1` }] })), 'an address that only starts like it').toBeUndefined()
  })

  it('names an asset by the planner\'s spelling and gives it its network', async () => {
    const read = await readOffer(request({ accepts: [usdc, { code: 'ETH_0_1', asset: 'USDC', to: ETH_TO, chain: 'sepolia' }, { code: 'ETH_0_1', to: ETH_TO }, btc] }), NOW, PAYEES)
    expect(read.ok && read.offer.accepts.map((accept) => accept.asset)).toEqual([
      { code: 'ETH_0_1', asset: 'USDC' }, { code: 'ETH_0_1', asset: 'USDC@sepolia' }, { code: 'ETH_0_1', asset: 'ETH' }, { code: 'BTC_0_1', asset: 'BTC' }
    ])
  })
})

describe('readOffer: the ask the planner reads', () => {
  it('states an accept in its own asset only when the price is in that asset, or a dollar price is paid in a dollar coin', async () => {
    const dollars = await readOffer(request(), NOW, PAYEES)
    expect(dollars.ok && dollars.ask.accepts).toEqual([{ asset: { code: 'ETH_0_1', asset: 'USDC' }, amount: '25.00' }])
    const bitcoin = await readOffer(request({ amount: { value: '0.00021', unit: 'BTC' } }), NOW, PAYEES)
    expect(bitcoin.ok && bitcoin.ask.accepts).toEqual([{ asset: { code: 'BTC_0_1', asset: 'BTC' }, amount: '0.00021' }])
    const euros = await readOffer(request({ amount: { value: '25.00', unit: 'EUR' } }), NOW, PAYEES)
    expect(euros.ok && euros.ask.accepts).toEqual([])
    expect(dollars.ok && dollars.ask.unit).toEqual({ symbol: 'USD', decimals: 2 })
  })

  it('carries no address, invoice or reference into the ask', async () => {
    const read = await readOffer(request({ reference: 'order-1' }), NOW, PAYEES)
    expect(JSON.stringify(read.ok && read.ask)).not.toMatch(/0x5290|bc1q|order-1/)
  })

  it('adds the Lightning route only when the invoice agrees with a price in BTC, is on the main network, carries an amount and has not expired', async () => {
    const at = Math.floor(NOW / 1000) - 60
    const lightning = (over: Parameters<typeof validInvoice>[0]): PaymentAccept => ({ ...btc, lightning: validInvoice(over) })
    const agrees = await readOffer(request({ amount: { value: '0.0001', unit: 'BTC' }, accepts: [lightning({ hash: HASH, amountSats: 10_000, timestamp: at })] }), NOW, PAYEES)
    expect(agrees.ok && agrees.ask.accepts.map((accept) => accept.asset.code)).toEqual(['BTC_0_1', 'LN_0_1'])
    expect(agrees.ok && agrees.offer.accepts[0]?.lightning).toBeDefined()
    for (const [name, accept, amount] of [
      ['a different amount', lightning({ hash: HASH, amountSats: 20_000, timestamp: at }), '0.0001'],
      ['no amount', lightning({ hash: HASH, timestamp: at }), '0.0001'],
      ['an expired invoice', lightning({ hash: HASH, amountSats: 10_000, timestamp: at - 7200, expirySeconds: 60 }), '0.0001'],
      ['a test network', lightning({ hash: HASH, amountSats: 10_000, timestamp: at, hrp: 'lntb100u' }), '0.0001'],
      ['a price in dollars', lightning({ hash: HASH, amountSats: 10_000, timestamp: at }), '25.00']
    ] as const) {
      const read = await readOffer(request({ amount: { value: amount, unit: amount === '25.00' ? 'USD' : 'BTC' }, accepts: [accept] }), NOW, PAYEES)
      expect(read.ok && read.ask.accepts.some((entry) => entry.asset.code === 'LN_0_1'), name).toBe(false)
      expect(read.ok && read.offer.accepts[0]?.lightning, name).toBeUndefined()
    }
  })
})

describe('readOffer: the deadline and the reference', () => {
  it('reads an ISO time in UTC and refuses another spelling', async () => {
    const read = await readOffer(request({ deadline: '2026-10-18T20:00Z' }), NOW, PAYEES)
    expect(read.ok && read.offer.deadlineAt).toBe(Date.parse('2026-10-18T20:00Z'))
    for (const bad of ['2026-10-18', '2026-10-18T20:00+02:00', 'tomorrow', '2026-13-45T25:61Z', '']) expect(await refusal(request({ deadline: bad })), bad).toBeDefined()
  })

  it('refuses a reference that is long or holds control or direction characters', async () => {
    expect(await refusal(request({ reference: 'order-1042' }))).toBeUndefined()
    for (const bad of ['x'.repeat(121), 'line\nbreak', 'bidi‮override', 'zero​width']) expect(await refusal(request({ reference: bad })), bad).toBeDefined()
  })

  it('refuses a reference padded with a character that draws as a blank, by the one definition of those', async () => {
    for (const [name, blank] of [
      ['the Braille blank', '\u2800'], ['the Hangul filler', '\u3164'], ['a zero-width space', '\u200b'], ['a left-to-right mark', '\u200e'],
      ['a right-to-left override', '\u202e'], ['a zero-width joiner', '\u200d'], ['a private-use character', '\ue000']
    ] as const) {
      expect(await refusal(request({ reference: `order-1042${blank}` })), name).toMatch(/draws as nothing or as a blank/)
    }
    expect(await refusal(request({ reference: 'order 1042: coffee, \u00e9 and \u4e2d' }))).toBeUndefined()
  })

  it('reads a reference that spells an emoji with a variation selector, and still refuses a blank beside it', async () => {
    for (const reference of ['Coffee \u2615\ufe0f', 'Thanks \u2764\ufe0f', 'text form \u2764\ufe0e', 'ideographic \u{e0100} and \u{e01ef}']) {
      const read = await readOffer(request({ reference }), NOW, PAYEES)
      expect(read.ok && read.offer.reference, reference).toBe(reference)
    }
    for (const blank of ['\u2800', '\u3164', '\u200b', '\u200e', '\u200d', '\ue000']) {
      expect(await refusal(request({ reference: `Coffee \u2615\ufe0f${blank}` })), blank).toMatch(/draws as nothing or as a blank/)
    }
  })
})
