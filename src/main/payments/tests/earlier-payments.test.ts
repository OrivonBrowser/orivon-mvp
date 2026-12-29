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

  it('names an earlier send made in the wallet page as one sent from the wallet, and a site called `wallet` as a site', () => {
    const own = earlierPayments([earlier({ origin: 'orivon://wallet' })], paying({ origin: 'orivon://wallet' }))
    expect(own.lines[0]).toContain('(0.0001 BTC sent from your wallet, to bc1qw508d6qe...7kv8f3t4)')
    expect(own.lines[0]).not.toContain('for wallet')
    const site = earlierPayments([earlier({ origin: 'https://wallet' })], paying({ origin: 'https://wallet' }))
    expect(site.lines[0]).toContain('(0.0001 BTC for wallet, to bc1qw508d6qe...7kv8f3t4)')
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
    expect(said.lines[0]).toBe('An earlier payment (0.0001 BTC for shop.eth, to bc1qw508d6qe...7kv8f3t4) that its site was told had failed is now being mined. This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. If that cannot be done, the payment is not made.')
  })

  it('says a payment to someone else is built on the coins of one that is being mined', () => {
    const said = earlierPayments([late({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })], paying())
    expect(said.lines).toEqual(['This payment is built on the coins of an earlier payment (0.0001 BTC for other.eth, to bc1qar0srrr7...zzwf5mdq) that its site was told had failed and is now being mined. Only one of the two can be mined. If that cannot be done, the payment is not made.'])
  })

  it('names it with the ones that may still arrive', () => {
    const said = earlierPayments([earlier({ txid: 'b'.repeat(64) }), late()], paying())
    expect(said.lines).toHaveLength(2)
    expect(said.lines[1]).toContain('is now being mined')
  })
})

describe('the length of the sentences about earlier payments', () => {
  const REFUSED = 'If that cannot be done, the payment is not made.'
  const SITE = `${'s'.repeat(56)}.eth`
  /** A host name as long as one may be: 253 characters in labels of at most 63. */
  const LONGEST = [63, 63, 63, 61].map((length) => 'h'.repeat(length)).join('.')
  /** The longest amount and unit a stored payment may hold. */
  const AMOUNT = `${'9'.repeat(30)}.${'9'.repeat(30)}`

  /** Every sentence the module writes for one earlier payment, late or not, for each reason it is named and with or without a route. */
  const sentencesFor = (host: string, over: Partial<PendingPayment> = {}): Array<{ readonly late: boolean, readonly line: string }> => [false, true].flatMap((late) => {
    const pending = (more: Partial<PendingPayment>): PendingPayment => earlier({ origin: `https://${host}`, ...over, ...(late ? { late: true as const } : {}), ...more })
    return [
      earlierPayments([pending({})], paying({ origin: `https://${host}` })),
      earlierPayments([pending({ payee: OTHER_PAYEE })], paying({ origin: `https://${host}`, addresses: [] })),
      earlierPayments([pending({ from: ACCOUNT_B })], paying({ origin: `https://${host}` })),
      earlierPayments([pending({ payee: OTHER_PAYEE, from: ACCOUNT_B })], paying({ origin: 'https://other.eth', addresses: [] })),
      earlierPayments([pending({})], paying({ origin: `https://${host}`, bitcoin: undefined }))
    ].flatMap((said) => said.lines.map((line) => ({ late, line })))
  })

  it('keeps every sentence whole for a site name of 60 characters, within what the sheet keeps', () => {
    expect(SITE).toHaveLength(60)
    const sentences = sentencesFor(SITE, { amount: '0.000000000001' })
    expect(sentences).toHaveLength(10)
    for (const { line } of sentences) expect(line.length, line).toBeLessThanOrEqual(MAX_EARLIER_LENGTH)
    expect(sentences.some(({ line }) => line.includes(SITE) && line.endsWith(REFUSED))).toBe(true)
  })

  it('keeps every sentence within what the sheet keeps for a host of 253 characters and the longest amount and unit, naming the site shortened', () => {
    expect(LONGEST).toHaveLength(253)
    const sentences = sentencesFor(LONGEST, { amount: AMOUNT, unit: 'W'.repeat(12) })
    expect(sentences).toHaveLength(10)
    for (const { line } of sentences) {
      expect(line.length, line).toBeLessThanOrEqual(MAX_EARLIER_LENGTH)
      expect(line).not.toContain(LONGEST)
    }
    expect(sentences.filter(({ line }) => line.includes(`${LONGEST.slice(0, 40)}...${LONGEST.slice(-21)}`)).length).toBeGreaterThan(0)
  })

  it('ends each late sentence about a payment built on the same coins with the words that say the payment is not made', () => {
    for (const host of [SITE, LONGEST]) {
      const built = sentencesFor(host).filter(({ late, line }) => late && (/(?<!not )built on the same coins/.test(line) || line.includes('built on the coins of')))
      expect(built).toHaveLength(2)
      for (const { line } of built) expect(line.endsWith(REFUSED), line).toBe(true)
    }
  })
})
