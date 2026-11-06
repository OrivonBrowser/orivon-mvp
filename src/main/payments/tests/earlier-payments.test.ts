import { describe, expect, it } from 'vitest'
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
    expect(said.lines[0]).toContain('(0.0001 BTC for shop.eth, to bc1qar0srrr7...zzwf5mdq)')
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
    expect(said.lines.at(-1)).toBe('2 more earlier payments that the network has not shown are not listed here.')
    expect(earlierPayments(many.slice(0, MAX_NAMED + 1), paying()).lines.at(-1)).toBe('1 more earlier payment that the network has not shown is not listed here.')
  })
})
