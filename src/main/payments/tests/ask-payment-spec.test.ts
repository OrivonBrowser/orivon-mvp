// The amount line of the payment sheet. A link scheme declares no parameter that is its amount, so the number of a link's payment is the reading of the integration that read the link: the sheet
// says whose reading it is on the line, in a name that cannot pass for the browser's, and a page's own payment, which states its amount itself, is drawn as it was.
import { describe, expect, it } from 'vitest'
import type { PaymentFrame } from '../../shell/confirm-sheet/payment-body.js'
import { specOf } from '../ask-payment-spec.js'
import { readOffer } from '../pay-offer.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const frame = { operationScore: 'not rated', risk: 'medium', body: { kind: 'shell' }, confirmLabel: 'Pay' } as unknown as PaymentFrame
const site = { level: null }

const offerOf = (amountBy?: string) => {
  const read = readOffer({ amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' }, 1_800_000_000_000)
  if (!read.ok) throw new Error(read.message)
  return amountBy === undefined ? read.offer : { ...read.offer, amountBy }
}
const amountOf = (amountBy?: string): string | undefined => specOf('https://shop.example', site, offerOf(amountBy), false, frame).facts.rows.find((row) => row.label === 'Amount')?.value

describe('the amount line of a payment a link made', () => {
  it('says the amount is as the integration that read the link read it', () => {
    expect(amountOf('Pay links')).toBe('0.001 BTC, as Pay links read it')
  })

  it('names an integration whose name would pass for the browser\'s with who said it', () => {
    expect(amountOf('Orivon Bitcoin payment links')).toBe('0.001 BTC, as Orivon Bitcoin payment links (as it names itself) read it')
  })

  it('draws a long name cut within the bound a qualified name keeps, never past it', () => {
    const value = amountOf(`Pay ${'links '.repeat(40)}`) ?? ''
    expect(value.startsWith('0.001 BTC, as Pay links links')).toBe(true)
    expect(value.endsWith(' read it')).toBe(true)
    expect(value.length).toBeLessThan(120)
  })

  it('keeps the line the shell\'s own, under its own label, and leaves the page\'s words and the verb as they were', () => {
    const spec = specOf('https://shop.example', site, offerOf('Pay links'), false, frame)
    expect(spec.facts.rows.map((row) => row.label)).toEqual(['Amount', 'The page says'])
    expect(spec.facts.rows[0]).not.toHaveProperty('payload')
    expect(spec.verb).toBe('pay 0.001 BTC')
    expect(spec.facts.headline).toBe('Pay 0.001 BTC')
  })
})

describe('the amount line of a payment a page stated', () => {
  it('is the amount alone, as it was', () => {
    expect(amountOf()).toBe('0.001 BTC')
  })
})
