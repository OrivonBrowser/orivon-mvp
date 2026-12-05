import { describe, expect, it } from 'vitest'
import { validInvoice } from '../../../payments/tests/invoice-builder.js'
import { MAX_SAYS, readLinkAnswer } from '../link-answer.js'

const MERCHANT = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const LINK = `bitcoin:${MERCHANT}?amount=0.001&label=Order&message=1042`
const REQUEST = { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ coin: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' }

describe('what a payment link row answers', () => {
  it('reads a request as the one a page would pass orivon.pay, a way to be paid naming its coin as code', () => {
    expect(readLinkAnswer({ request: REQUEST, says: null }, LINK)).toEqual({
      kind: 'pay',
      request: { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: MERCHANT }], reference: 'Order: 1042' }
    })
  })

  it('reads words said instead of a request, as the row spoke them', () => {
    expect(readLinkAnswer({ request: null, says: 'This link cannot be paid here.' }, LINK)).toEqual({ kind: 'say', words: 'This link cannot be paid here.' })
  })

  it('refuses an answer that is both or neither, or not an object', () => {
    for (const answer of [{ request: REQUEST, says: 'and words' }, { request: null, says: null }, 'a string', null, [REQUEST]]) {
      expect(readLinkAnswer(answer, LINK).kind, JSON.stringify(answer)).toBe('wrong')
    }
  })

  it('refuses words that are empty, longer than the module allows or hold a character that draws as nothing', () => {
    for (const says of ['   ', 'x'.repeat(MAX_SAYS + 1), 'Order‮1042', 'a​b']) {
      expect(readLinkAnswer({ request: null, says }, LINK).kind, says).toBe('wrong')
    }
  })

  it('refuses a request that sends the money to an address the link does not contain', () => {
    const other = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
    expect(readLinkAnswer({ request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: other }] }, says: null }, LINK)).toMatchObject({ kind: 'wrong', why: expect.stringContaining('address the link does not contain') })
    expect(readLinkAnswer({ request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: MERCHANT }, { coin: 'BTC_0_1', to: other }] }, says: null }, LINK).kind).toBe('wrong')
  })

  it('accepts a destination the link writes in capitals or with escapes, and refuses an invoice the link does not contain', () => {
    expect(readLinkAnswer({ request: REQUEST, says: null }, `BITCOIN:${MERCHANT.toUpperCase()}?AMOUNT=0.001`).kind).toBe('pay')
    expect(readLinkAnswer({ request: REQUEST, says: null }, `bitcoin:${MERCHANT.replace('qw5', '%71w5')}?amount=0.001`).kind).toBe('pay')
    const invoice = 'lnbc2500u1pjexample'
    expect(readLinkAnswer({ request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: MERCHANT, lightning: invoice }] }, says: null }, `${LINK}&lightning=${invoice}`).kind).toBe('pay')
    expect(readLinkAnswer({ request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: MERCHANT, lightning: invoice }] }, says: null }, LINK)).toMatchObject({ kind: 'wrong', why: expect.stringContaining('the link does not contain') })
  })

  it('refuses an amount the link does not state, whether it is larger than the link\'s, absent from it, or only the digits inside an address', () => {
    const asked = (value: string, link: string) => readLinkAnswer({ request: { ...REQUEST, amount: { value, unit: 'BTC' } }, says: null }, link)
    expect(asked('2', LINK)).toMatchObject({ kind: 'wrong', why: expect.stringContaining('amount the link neither states') })
    expect(asked('0.01', LINK).kind).toBe('wrong')
    expect(asked('0.0010', LINK).kind).toBe('wrong')
    expect(asked('0.001', `bitcoin:${MERCHANT}`).kind).toBe('wrong')
    // The one a link writes among others, in capitals or escaped, is the link's own.
    expect(asked('0.001', LINK).kind).toBe('pay')
    expect(asked('0.001', `BITCOIN:${MERCHANT}?AMOUNT=0.001`).kind).toBe('pay')
    expect(asked('0.001', `bitcoin:${MERCHANT}?amount=0%2E001`).kind).toBe('pay')
    // A number that is only a part of the address (the 8 of kv8f3t4) is not an amount the link states.
    expect(asked('8', `bitcoin:${MERCHANT}`).kind).toBe('wrong')
    expect(asked('1', `bitcoin:${MERCHANT}?label=Order`).kind).toBe('wrong')
  })

  it('takes an amount the link does not write when an invoice it carries asks exactly that, and no other', () => {
    const invoice = validInvoice({ hash: new Uint8Array(32).fill(5), amountSats: 25_000 })
    const noAmount = validInvoice({ hash: new Uint8Array(32).fill(5) })
    const link = `bitcoin:${MERCHANT}?lightning=${invoice}`
    const ways = [{ coin: 'BTC_0_1', to: MERCHANT, lightning: invoice }]
    const asked = (value: string, unit = 'BTC', text = link) => readLinkAnswer({ request: { amount: { value, unit }, accepts: ways }, says: null }, text)
    expect(asked('0.00025').kind).toBe('pay')
    expect(asked('0.00026')).toMatchObject({ kind: 'wrong', why: expect.stringContaining('amount the link neither states') })
    expect(asked('2').kind).toBe('wrong')
    expect(asked('0.00025', 'USD').kind).toBe('wrong')
    expect(asked('0.00025', 'BTC', `bitcoin:${MERCHANT}`)).toMatchObject({ kind: 'wrong', why: expect.stringContaining('the link does not contain') })
    // An invoice that names no amount, or is not one, states nothing.
    const bare = [{ coin: 'BTC_0_1', to: MERCHANT, lightning: noAmount }]
    expect(readLinkAnswer({ request: { amount: { value: '0.00025', unit: 'BTC' }, accepts: bare }, says: null }, `bitcoin:${MERCHANT}?lightning=${noAmount}`).kind).toBe('wrong')
    const junk = [{ coin: 'BTC_0_1', to: MERCHANT, lightning: 'lnbc250u1pjexample' }]
    expect(readLinkAnswer({ request: { amount: { value: '0.00025', unit: 'BTC' }, accepts: junk }, says: null }, `bitcoin:${MERCHANT}?lightning=lnbc250u1pjexample`).kind).toBe('wrong')
  })

  it('refuses a request that is not an amount and ways to be paid', () => {
    for (const request of [{ accepts: REQUEST.accepts }, { amount: REQUEST.amount }, { amount: { value: 1, unit: 'BTC' }, accepts: REQUEST.accepts }, { ...REQUEST, accepts: ['x'] }, { ...REQUEST, accepts: [{ to: MERCHANT }] }, { ...REQUEST, reference: 5 }]) {
      expect(readLinkAnswer({ request, says: null }, LINK).kind, JSON.stringify(request)).toBe('wrong')
    }
  })
})
