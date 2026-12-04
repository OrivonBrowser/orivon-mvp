import { describe, expect, it } from 'vitest'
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
    expect(readLinkAnswer({ request: { ...REQUEST, accepts: [{ coin: 'BTC_0_1', to: MERCHANT, lightning: invoice }] }, says: null }, LINK)).toMatchObject({ kind: 'wrong', why: expect.stringContaining('invoice the link does not contain') })
  })

  it('refuses a request that is not an amount and ways to be paid', () => {
    for (const request of [{ accepts: REQUEST.accepts }, { amount: REQUEST.amount }, { amount: { value: 1, unit: 'BTC' }, accepts: REQUEST.accepts }, { ...REQUEST, accepts: ['x'] }, { ...REQUEST, accepts: [{ to: MERCHANT }] }, { ...REQUEST, reference: 5 }]) {
      expect(readLinkAnswer({ request, says: null }, LINK).kind, JSON.stringify(request)).toBe('wrong')
    }
  })
})
