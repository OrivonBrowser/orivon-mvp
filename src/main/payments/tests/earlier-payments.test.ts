import { describe, expect, it } from 'vitest'
import { MAX_EARLIER_LENGTH } from '../../shell/confirm-sheet/payment-body.js'
import { earlierPayments, MAX_NAMED } from '../earlier-payments.js'
import type { PayingNow } from '../earlier-payments.js'
import type { PendingPayment } from '../pending-payments.js'

const PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const OTHER_PAYEE = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const ACCOUNT_A = 'bc1qaccounta00000000000000000000000000000'
const ACCOUNT_B = 'bc1qaccountb00000000000000000000000000000'

const earlier = (over: Partial<PendingPayment> = {}): PendingPayment => ({ origin: 'https://shop.eth', payee: PAYEE, amount: '0.0001', unit: 'BTC', txid: 'a'.repeat(64), from: ACCOUNT_A, ...over })
const paying = (over: Partial<PayingNow> = {}): PayingNow => ({ origin: 'https://shop.eth', addresses: [PAYEE], bitcoin: { spends: true, from: ACCOUNT_B }, ...over })

describe('what the sheet says of earlier payments that may still arrive', () => {
  it('says nothing when there are none, or when none is for this payee or this site and none is what the payment is built on', () => {
    expect(earlierPayments([], paying())).toEqual({ lines: [], warns: false })
    expect(earlierPayments([earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE })], paying())).toEqual({ lines: [], warns: false })
  })

  it('names an earlier payment to the same payee paid from another Account, and says both could be mined', () => {
    const said = earlierPayments([earlier()], paying())
    expect(said.warns).toBe(true)
    expect(said.lines).toEqual(['An earlier payment (0.0001 BTC for shop.eth, to bc1qw508d6qe...7kv8f3t4) was sent and the network has not shown it, so it may still arrive. This payment is not built on the same coins, so both could be mined and you would pay twice.'])
  })

  it('names it when the new payment is paid with something other than Bitcoin', () => {
    const said = earlierPayments([earlier()], paying({ bitcoin: { spends: false, from: undefined } }))
    expect(said.warns).toBe(true)
    expect(said.lines[0]).toContain('is not built on the same coins, so both could be mined and you would pay twice')
  })

  it('names an earlier payment made for the same site to another payee', () => {
    const said = earlierPayments([earlier({ payee: OTHER_PAYEE })], paying({ addresses: [PAYEE] }))
    expect(said.warns).toBe(true)
    expect(said.lines).toEqual(['An earlier payment (0.0001 BTC for shop.eth, to bc1qar0srrr7...zzwf5mdq) was sent and the network has not shown it, so it may still arrive. This payment is not built on the same coins, so both could be mined; if this pays for the same thing, you would pay twice.'])
  })

  it('names an earlier payment to one of the other addresses the page can be paid at', () => {
    expect(earlierPayments([earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE })], paying({ addresses: [PAYEE, OTHER_PAYEE] })).warns).toBe(true)
  })

  it('says only one of the two can be mined when the payment is a Bitcoin payment from the address that sent the earlier one', () => {
    const said = earlierPayments([earlier({ from: ACCOUNT_B })], paying())
    expect(said.lines[0]).toContain('This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. If that cannot be done, the payment is not made.')
  })

  it('says a payment to someone else is built on the coins of a pending one, and that the pending one never arrives if this is mined', () => {
    const said = earlierPayments([earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })], paying())
    expect(said.warns).toBe(true)
    expect(said.lines).toEqual(['This payment is built on the coins of an earlier payment (0.0001 BTC for other.eth, to bc1qar0srrr7...zzwf5mdq) that the network has not shown. Only one of the two can be mined: if this one is, that payment never arrives.'])
  })

  it('does not say a payment is built on coins when it is paid from another address, not Bitcoin, or from an address that could not be read', () => {
    const unrelated = earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })
    expect(earlierPayments([unrelated], paying({ bitcoin: { spends: true, from: ACCOUNT_A } })).warns).toBe(false)
    expect(earlierPayments([unrelated], paying({ bitcoin: { spends: false, from: ACCOUNT_B } })).warns).toBe(false)
    expect(earlierPayments([unrelated], paying({ bitcoin: { spends: true, from: undefined } })).warns).toBe(false)
  })

  it('names a payment for the same site without claiming anything about the coins when no route is selected', () => {
    const said = earlierPayments([earlier()], paying({ bitcoin: undefined }))
    expect(said.lines[0]).toContain('A payment now could be mined beside it.')
    expect(said.lines[0]).not.toContain('coins')
  })

  it('names the first earlier payments and counts the rest', () => {
    const many = Array.from({ length: MAX_NAMED + 2 }, (_, at) => earlier({ txid: String(at).repeat(64).slice(0, 64) }))
    const said = earlierPayments(many, paying())
    expect(said.lines).toHaveLength(MAX_NAMED + 1)
    expect(said.lines.at(-1)).toBe('2 more earlier payments that may still be mined are not listed here.')
    expect(earlierPayments(many.slice(0, MAX_NAMED + 1), paying()).lines.at(-1)).toBe('1 more earlier payment that may still be mined is not listed here.')
  })
})

describe('what the sheet says of an earlier payment a node showed after its site was told it had failed', () => {
  const late = (over: Partial<PendingPayment> = {}): PendingPayment => earlier({ late: true, ...over })

  it('says it is being mined and that paying again pays twice, for the same payee', () => {
    const said = earlierPayments([late()], paying())
    expect(said.warns).toBe(true)
    expect(said.lines).toEqual(['An earlier payment (0.0001 BTC for shop.eth, to bc1qw508d6qe...7kv8f3t4) that its site was told had failed is now being mined; paying again pays twice.'])
  })

  it('does not say it may still arrive, since a node shows it, whatever pays the new payment', () => {
    expect(earlierPayments([late()], paying({ bitcoin: undefined })).lines[0]).not.toContain('may still arrive')
    expect(earlierPayments([late()], paying({ bitcoin: { spends: false, from: undefined } })).lines[0]).toContain('is now being mined; paying again pays twice.')
  })

  it('leaves the doubt to the person when it was made for the same site to another payee', () => {
    const said = earlierPayments([late({ payee: OTHER_PAYEE })], paying({ addresses: [PAYEE] }))
    expect(said.lines).toEqual(['An earlier payment (0.0001 BTC for shop.eth, to bc1qar0srrr7...zzwf5mdq) that its site was told had failed is now being mined; if this pays for the same thing, paying again pays twice.'])
  })

  it('says only one of the two can be mined when the new payment is built on the same coins', () => {
    const said = earlierPayments([late({ from: ACCOUNT_B })], paying())
    expect(said.lines[0]).toBe('An earlier payment (0.0001 BTC for shop.eth, to bc1qw508d6qe...7kv8f3t4) that its site was told had failed is now being mined. This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice.')
  })

  it('says a payment to someone else is built on the coins of one that is being mined', () => {
    const said = earlierPayments([late({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })], paying())
    expect(said.lines).toEqual(['This payment is built on the coins of an earlier payment (0.0001 BTC for other.eth, to bc1qar0srrr7...zzwf5mdq) that its site was told had failed and is now being mined. Only one of the two can be mined.'])
  })

  it('names it with the ones that may still arrive', () => {
    const said = earlierPayments([earlier({ txid: 'b'.repeat(64) }), late()], paying())
    expect(said.lines).toHaveLength(2)
    expect(said.lines[1]).toContain('is now being mined')
  })
})

describe('the length of the sentences about earlier payments', () => {
  const SITE = `${'s'.repeat(56)}.eth`

  it('keeps every sentence whole for a site name of 60 characters, within what the sheet keeps', () => {
    expect(SITE).toHaveLength(60)
    const sentences = [false, true].flatMap((late) => {
      const pending = (over: Partial<PendingPayment>): PendingPayment => earlier({ origin: `https://${SITE}`, amount: '0.000000000001', ...(late ? { late: true as const } : {}), ...over })
      return [
        earlierPayments([pending({})], paying({ origin: `https://${SITE}` })),
        earlierPayments([pending({ payee: OTHER_PAYEE })], paying({ origin: `https://${SITE}`, addresses: [] })),
        earlierPayments([pending({ from: ACCOUNT_B })], paying({ origin: `https://${SITE}` })),
        earlierPayments([pending({ payee: OTHER_PAYEE, from: ACCOUNT_B })], paying({ origin: 'https://other.eth', addresses: [] })),
        earlierPayments([pending({})], paying({ origin: `https://${SITE}`, bitcoin: undefined }))
      ].flatMap((said) => said.lines)
    })
    expect(sentences).toHaveLength(10)
    for (const sentence of sentences) expect(sentence.length, sentence).toBeLessThanOrEqual(MAX_EARLIER_LENGTH)
    expect(sentences.some((sentence) => sentence.includes(SITE) && sentence.endsWith('If that cannot be done, the payment is not made.'))).toBe(true)
  })
})
