import { describe, expect, it } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { QuotedLeg } from '../../../payments/types.js'
import type { Confirmation, PaymentHold } from '../../shell/confirm-sheet/ask-confirmation.js'
import type { ConfirmAnswer, ConfirmSpec } from '../../shell/confirm-sheet/confirm-spec.js'
import { needsTwoPresses } from '../../shell/confirm-sheet/confirm-spec.js'
import type { PaymentControl } from '../../shell/confirm-sheet/payment-body.js'
import { createPaymentSheet } from '../ask-payment.js'
import type { AskPaymentDeps } from '../ask-payment.js'
import { readOffer } from '../pay-offer.js'
import type { PaymentSheetInput } from '../pay-sheet.js'
import type { PendingPayment } from '../pending-payments.js'
import type { BeginResult, ConfirmedPayment, PaymentRunner } from '../runner.js'

const NOW = 1_800_000_000_000
const SITE = 'https://shop.eth'
const BTC = { code: 'BTC_0_1', asset: 'BTC' }
const PAYEE = 'bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4'
const OTHER_PAYEE = 'bc1qar0srrr7xfkvy5l643lydnw9re59gtzzwf5mdq'
const ACCOUNT_A = 'bc1qaccounta00000000000000000000000000000'
const ACCOUNT_B = 'bc1qaccountb00000000000000000000000000000'

/** A direct Bitcoin transfer, the way the built-in facilitator quotes one. */
const transfer: Facilitator = {
  id: 'direct-transfer',
  origin: 'https://direct.example',
  mechanisms: ['transfer'],
  serves: (from, to) => from.asset === 'BTC' && to.asset === 'BTC',
  quote: async (request) => [{
    from: request.from, to: request.to, mechanism: 'transfer', input: request.amount, output: request.amount, fee: { asset: BTC, amount: 1_000n },
    expiresAt: NOW + 3_600_000, duration: { expected: 60, worst: 600 }, custody: 'none', whoCanStop: ['you'], ifItFails: 'the transaction stays on the network'
  } satisfies QuotedLeg],
  prepare: async (leg) => ({ input: leg.input, output: leg.output, fee: leg.fee, target: leg.target ?? PAYEE })
}

interface Opened { readonly spec: ConfirmSpec, readonly payment: PaymentControl, readonly answer: (answer: ConfirmAnswer) => void }

function rig (pending: readonly PendingPayment[], bitcoinFrom: string | null = ACCOUNT_B) {
  const opens: Opened[] = []
  const begun: ConfirmedPayment[] = []
  const runner = {
    begin: (payment: ConfirmedPayment): BeginResult => { begun.push(payment); return { ok: true, id: 'pay-1', outcome: Promise.resolve('paid'), txid: Promise.resolve('f'.repeat(64)), preimage: Promise.resolve(undefined) } },
    view: () => ({ items: [] }),
    onChange: () => () => {}
  } as unknown as PaymentRunner
  const deps: AskPaymentDeps = {
    plan: () => ({
      facilitators: () => [transfer],
      supportedAssets: () => [{ asset: BTC, decimals: 8 }],
      holdings: async () => [{ asset: BTC, balance: 10n ** 8n }],
      rules: () => ({ rules: () => NO_RULES, ruleContext: (unit) => ({ unit, priceFee: () => 0n }) }),
      scores: { rate: async (routes) => routes },
      now: () => NOW,
      codeAt: async () => false
    }),
    runner: () => runner,
    shell: {
      findTab: () => ({ window: {} as never, tabId: 'a', sender: 7 }),
      open: (_window, _tab, spec, opened) => {
        let resolve: (answer: ConfirmAnswer) => void = () => {}
        const answer = new Promise<ConfirmAnswer>((done) => { resolve = done })
        opens.push({ spec, payment: opened.payment as PaymentControl, answer: (value) => { resolve(value) } })
        return { answer, failed: async () => {}, finish: () => {} } satisfies Confirmation
      },
      hold: () => ({ release: () => {}, navigated: () => false }) satisfies PaymentHold,
      stillOn: () => true
    },
    ownAddress: async () => bitcoinFrom ?? undefined,
    pending: () => pending,
    siteScore: async () => ({ level: 4 }),
    facilitatorName: (id) => id,
    account: async () => 'Main account',
    log: () => {}
  }
  const read = readOffer({ amount: { value: '0.0001', unit: 'BTC' }, accepts: [{ code: 'BTC_0_1', to: PAYEE }] }, NOW)
  if (!read.ok) throw new Error(read.message)
  const input: PaymentSheetInput = { origin: SITE, tab: { id: 7 }, offer: read.offer, ask: read.ask, unprotected: false, signal: new AbortController().signal }
  const until = async (done: () => boolean): Promise<void> => { for (let turn = 0; turn < 200 && !done(); turn += 1) await new Promise((resolve) => setTimeout(resolve, 2)) }
  return { show: async () => { const shown = createPaymentSheet(deps).show(input); await until(() => opens.length > 0); return shown }, opens, begun, until }
}

const earlier = (over: Partial<PendingPayment> = {}): PendingPayment => ({ origin: SITE, payee: PAYEE, amount: '0.0001', unit: 'BTC', txid: 'a'.repeat(64), from: ACCOUNT_A, ...over })

describe('the payment sheet and the payments that may still arrive', () => {
  it('names a payment from another Account to the same payee that the network has not shown, and asks for two presses', async () => {
    const made = rig([earlier({ from: ACCOUNT_A })])
    const result = made.show()
    await made.until(() => made.opens.length > 0)
    const sheet = made.opens[0] as Opened
    expect(sheet.payment.frame().body.earlier).toEqual(['An earlier payment (0.0001 BTC for shop.eth, to bc1qw508d6qe...7kv8f3t4) was sent and the network has not shown it, so it may still arrive. This payment is not built on the same coins, so both could be mined and you would pay twice.'])
    expect(sheet.spec.risk).toBe('high')
    expect(needsTwoPresses(sheet.spec)).toBe(true)
    sheet.answer('reject')
    await result
  })

  it('does not block a payment the person confirms after the warning', async () => {
    const made = rig([earlier()])
    const result = made.show()
    await made.until(() => made.opens.length > 0)
    const sheet = made.opens[0] as Opened
    const row = sheet.payment.frame().body.selected as string
    expect(sheet.payment.payable(row)).toBe(true)
    sheet.payment.pay(row)
    sheet.answer('confirm')
    await made.until(() => made.begun.length > 0)
    expect(made.begun).toHaveLength(1)
    expect((await result).kind).toBe('confirmed')
  })

  it('says a payment to someone else is built on the coins of a pending one when it is paid from the same address', async () => {
    const made = rig([earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })])
    const result = made.show()
    await made.until(() => made.opens.length > 0)
    const sheet = made.opens[0] as Opened
    expect(sheet.payment.frame().body.earlier).toEqual(['This payment is built on the coins of an earlier payment (0.0001 BTC for other.eth, to bc1qar0srrr7...zzwf5mdq) that the network has not shown. Only one of the two can be mined: if this one is, that payment never arrives.'])
    expect(needsTwoPresses(sheet.spec)).toBe(true)
    sheet.answer('reject')
    await result
  })

  it('says nothing and asks for one press when the earlier payment is for someone else and from another address, or when none is pending', async () => {
    for (const pending of [[], [earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_A })]]) {
      const made = rig(pending)
      const result = made.show()
      await made.until(() => made.opens.length > 0)
      const sheet = made.opens[0] as Opened
      expect(sheet.payment.frame().body.earlier).toEqual([])
      expect(sheet.spec.risk).toBe('medium')
      expect(needsTwoPresses(sheet.spec)).toBe(false)
      sheet.answer('reject')
      await result
    }
  })

  it('does not claim the payment is built on a pending one when the address that pays could not be read', async () => {
    const made = rig([earlier({ origin: 'https://other.eth', payee: OTHER_PAYEE, from: ACCOUNT_B })], null)
    const result = made.show()
    await made.until(() => made.opens.length > 0)
    const sheet = made.opens[0] as Opened
    expect(sheet.payment.frame().body.earlier).toEqual([])
    sheet.answer('reject')
    await result
  })
})
