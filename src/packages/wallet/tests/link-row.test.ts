import { describe, expect, it } from 'vitest'
import { readLinkAnswer } from '../../../main/payments/link-answer.js'
import { readOffer } from '../../../main/payments/pay-offer.js'
import { NO_AMOUNT_WORDS, NO_ROUTE_WORDS, NOT_MAINNET_WORDS } from '../links/plan.js'
import { PAYEES } from '../../../main/payments/tests/payees.js'
import { UNREADABLE_WORDS, readLink } from '../links/row.js'

const ADDRESS = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const TESTNET = 'tb1qw508d6qejxtdg4y5r3zarvary0c5xw7kxpjzsx'
const NOW = 1_800_000_000_000

describe('what the links row answers to LINK_PAYMENT_0_1', () => {
  it('is the request in the module\'s shape for a link that states an amount, with the coin named by the field the module gives it', () => {
    expect(readLink(`bitcoin:${ADDRESS}?amount=0.001&label=Order&message=1042`, NOW)).toEqual({
      request: { amount: { value: '0.001', unit: 'BTC' }, accepts: [{ coin: 'BTC_0_1', to: ADDRESS }], reference: 'Order: 1042' },
      says: null
    })
  })

  it('is words and no request for a link that cannot be paid, one of the three the plan has', () => {
    expect(readLink(`bitcoin:${ADDRESS}`, NOW)).toEqual({ request: null, says: NO_AMOUNT_WORDS })
    expect(readLink(`bitcoin:${TESTNET}?amount=0.001`, NOW)).toEqual({ request: null, says: NOT_MAINNET_WORDS })
    expect(readLink(`bitcoin:?lno=lno1${'q'.repeat(30)}&amount=0.001`, NOW)).toEqual({ request: null, says: NO_ROUTE_WORDS })
  })

  it('is words for a link the reader does not read, never an error and never a request', () => {
    expect(readLink('bitcoin:not-an-address?amount=1', NOW)).toEqual({ request: null, says: UNREADABLE_WORDS })
    expect(readLink('', NOW)).toEqual({ request: null, says: UNREADABLE_WORDS })
  })

  it('is an answer the browser accepts: it passes the check of what a link was asked, as a request the payment reader reads, and as words', async () => {
    const link = `bitcoin:${ADDRESS}?amount=0.001&label=Order`
    const asked = readLinkAnswer(readLink(link, NOW), link)
    expect(asked.kind).toBe('pay')
    if (asked.kind === 'pay') expect((await readOffer(asked.request, NOW, PAYEES)).ok).toBe(true)
    const none = `bitcoin:${ADDRESS}`
    expect(readLinkAnswer(readLink(none, NOW), none)).toEqual({ kind: 'say', words: NO_AMOUNT_WORDS })
  })

  it('names only addresses its link contains, even for an address written in capitals', () => {
    const link = `BITCOIN:${ADDRESS.toUpperCase()}?amount=0.001`
    const answer = readLink(link, NOW)
    expect(answer.request?.accepts.every((way) => link.toLowerCase().includes(way.to.toLowerCase()))).toBe(true)
    expect(readLinkAnswer(answer, link).kind).toBe('pay')
  })
})
