import { describe, expect, it } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import type { Leg } from '../../../payments/types.js'
import { PayeeRefused, QuoteForgotten } from '../../../payments/facilitator.js'
import { prepareLater, termsNoWorse, stopOfWaitingLeg } from '../prepare-later.js'
import type { PrepareDeps } from '../prepare-later.js'
import { fakeFacilitator, heldOf, legOf, NOW, OWN, PAYEE, paymentOf, storedLeg } from './payments-fixture.js'

const signal = new AbortController().signal

const afterOne = (delivered: string | undefined, later = legOf(true)) => paymentOf({
  legs: [
    storedLeg({ state: 'done', held: delivered === undefined ? undefined : heldOf({ phase: 'done', delivered }) } as never),
    storedLeg({ leg: later, destination: PAYEE, refund: OWN })
  ]
})

function depsOf (facilitator: Facilitator | undefined, rules: PaymentRules = NO_RULES): PrepareDeps {
  return { facilitatorFor: (id) => id === facilitator?.id ? facilitator : undefined, rules: () => rules, ruleContext: (unit) => ({ unit, priceFee: (fee) => fee.amount }), now: () => NOW }
}

describe('a later leg, when its turn comes', () => {
  it('is prepared with its destination and the address its refund comes back to, the first time the facilitator learns either', async () => {
    const facilitator = fakeFacilitator()
    const answer = await prepareLater(depsOf(facilitator), afterOne('25000000'), 1, signal)
    expect(answer).toMatchObject({ ok: true, prepared: { input: 25_000_000n, target: PAYEE } })
    expect(facilitator.prepared).toEqual([{ destination: PAYEE, refund: { kind: 'address', address: OWN } }])
    expect(facilitator.quotes).toEqual([])
  })

  it('stops when the earlier leg delivered less than this one takes in, or nothing it can state', async () => {
    expect(await prepareLater(depsOf(fakeFacilitator()), afterOne('24999999'), 1, signal)).toEqual({ ok: false, reason: 'delivered-less', retry: false })
    expect(await prepareLater(depsOf(fakeFacilitator()), afterOne(undefined), 1, signal)).toEqual({ ok: false, reason: 'check-failed', retry: false })
  })

  it('stops when the facilitator is no longer there', async () => {
    expect(await prepareLater(depsOf(undefined), afterOne('25000000'), 1, signal)).toEqual({ ok: false, reason: 'no-executor', retry: false })
  })

  it('is quoted again when its quote ran out, and keeps the score it was chosen with', async () => {
    const facilitator = fakeFacilitator()
    const answer = await prepareLater(depsOf(facilitator), afterOne('25000000', legOf(true, 'fake', { expiresAt: NOW, score: 80 })), 1, signal)
    expect(facilitator.quotes).toHaveLength(1)
    expect(answer).toMatchObject({ ok: true, leg: { score: 80 } })
    expect(answer.ok && answer.leg.expiresAt > NOW).toBe(true)
  })

  it('is retried when the facilitator does not answer, and stopped for good when what it answers is not a quote', async () => {
    const expired = afterOne('25000000', legOf(true, 'fake', { expiresAt: NOW }))
    expect(await prepareLater(depsOf(fakeFacilitator({ quote: async () => { throw new Error('down') } })), expired, 1, signal)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
    expect(await prepareLater(depsOf(fakeFacilitator({ quote: async () => [{ nonsense: true }] as never })), expired, 1, signal)).toEqual({ ok: false, reason: 'quote-unavailable', retry: false })
    expect(await prepareLater(depsOf(fakeFacilitator({ prepare: async () => { throw new Error('down') } })), afterOne('25000000'), 1, signal)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
  })

  it('is quoted again at once when the facilitator forgot its quote and offers it at another fee now, and is judged by the rules at that fee', async () => {
    const forgot = (): ReturnType<typeof fakeFacilitator> => fakeFacilitator({ prepare: async (leg, details) => { if (leg.fee.amount !== 10n) throw new QuoteForgotten('gone'); return { input: leg.input, output: leg.output, fee: leg.fee, target: details.destination } } })
    const kept = afterOne('25000000', legOf(true, 'fake', { fee: { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 7n }, score: 80 }))
    const facilitator = forgot()
    expect(await prepareLater(depsOf(facilitator), kept, 1, signal)).toMatchObject({ ok: true, leg: { score: 80, fee: { amount: 10n } } })
    expect(facilitator.quotes).toHaveLength(1)
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'max-fee', amount: 8n, unit: 'USD' } as never] }
    expect(await prepareLater(depsOf(forgot(), rules), kept, 1, signal)).toMatchObject({ ok: false, reason: 'rule-broken' })
    expect(await prepareLater(depsOf(fakeFacilitator({ prepare: async () => { throw new QuoteForgotten('gone') } })), kept, 1, signal)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
  })

  it('is retried when nothing is offered for it now, forgotten or run out', async () => {
    const nothing = (): Facilitator => fakeFacilitator({ quote: async () => [], prepare: async () => { throw new QuoteForgotten('gone') } })
    for (const later of [legOf(true), legOf(true, 'fake', { expiresAt: NOW })]) expect(await prepareLater(depsOf(nothing()), afterOne('25000000', later), 1, signal)).toEqual({ ok: false, reason: 'quote-unavailable', retry: true })
  })

  it('ends a leg an installed facilitator refused, with no retry', async () => {
    const refuses = fakeFacilitator({ prepare: async () => { throw new PayeeRefused('the facilitator refused this payment') } })
    expect(await prepareLater(depsOf(refuses), afterOne('25000000'), 1, signal)).toEqual({ ok: false, reason: 'check-failed', retry: false })
  })

  it('is judged against the rules the person has now, and a rule set aside for this payment does not stop it', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] }
    const custodial = legOf(true, 'fake', { custody: 'custodial' })
    expect(await prepareLater(depsOf(fakeFacilitator(), rules), afterOne('25000000', custodial), 1, signal)).toEqual({ ok: false, reason: 'rule-broken', retry: false })
    expect((await prepareLater(depsOf(fakeFacilitator(), rules), { ...afterOne('25000000', custodial), waived: ['never-custodial'] }, 1, signal)).ok).toBe(true)
  })

  it('is stopped by a rule this version cannot read, which only the person setting that rule aside for this payment lifts, never another rule set aside', async () => {
    const unread: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'unread' }] }
    const facilitator = fakeFacilitator()
    expect(await prepareLater(depsOf(facilitator, unread), afterOne('25000000'), 1, signal)).toEqual({ ok: false, reason: 'rule-broken', retry: false })
    expect(facilitator.prepared).toEqual([])
    expect(await prepareLater(depsOf(facilitator, unread), { ...afterOne('25000000'), waived: ['never-custodial', 'max-fee'] }, 1, signal)).toEqual({ ok: false, reason: 'rule-broken', retry: false })
    expect((await prepareLater(depsOf(fakeFacilitator(), unread), { ...afterOne('25000000'), waived: ['unread'] }, 1, signal)).ok).toBe(true)
  })

  it('stops a leg that waited for its signature when a rule appears that this version cannot read, unless that rule was set aside for the payment', () => {
    const unread: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'unread' }] }
    const waiting = afterOne('25000000')
    expect(stopOfWaitingLeg(depsOf(fakeFacilitator(), NO_RULES), waiting, 1)).toBeUndefined()
    expect(stopOfWaitingLeg(depsOf(fakeFacilitator(), unread), waiting, 1)).toBe('rule-broken')
    expect(stopOfWaitingLeg(depsOf(fakeFacilitator(), unread), { ...waiting, waived: ['unread'] }, 1)).toBeUndefined()
  })

  it('is judged again by what the facilitator prepared when that differs from what it quoted', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'max-fee', amount: 50n, unit: 'USD' } as never] }
    const dearer = fakeFacilitator({ prepare: async (leg, details) => ({ input: leg.input, output: leg.output, fee: { ...leg.fee, amount: 5_000n }, target: details.destination }) })
    const answer = await prepareLater(depsOf(dearer, rules), afterOne('25000000'), 1, signal)
    expect(answer.ok).toBe(false)
  })
})

describe('a later leg prepared for less than the payee is owed', () => {
  const lowered = (output: (leg: Leg) => bigint) => fakeFacilitator({ prepare: async (leg, details) => ({ input: leg.input, output: output(leg), fee: leg.fee, target: details.destination }) })
  const threeLegs = (middle: Leg) => paymentOf({
    legs: [
      storedLeg({ state: 'done', held: heldOf({ phase: 'done', delivered: '1000000000000000' }) } as never),
      storedLeg({ leg: middle }),
      storedLeg({ leg: legOf(true), destination: PAYEE })
    ]
  })

  it('stops the last leg when it is prepared for less than the output confirmed, and the earlier legs\' funds stay in the wallet', async () => {
    const facilitator = lowered((leg) => leg.output - 1n)
    expect(await prepareLater(depsOf(facilitator), afterOne('25000000'), 1, signal)).toEqual({ ok: false, reason: 'pays-less', retry: false })
    expect(facilitator.quotes).toEqual([])
  })

  it('stops a last leg that had to be quoted again when it is prepared for less than the output confirmed', async () => {
    const answer = await prepareLater(depsOf(lowered(() => 25_000_000n - 1n)), afterOne('25000000', legOf(true, 'fake', { expiresAt: NOW })), 1, signal)
    expect(answer).toEqual({ ok: false, reason: 'pays-less', retry: false })
  })

  it('lets the last leg go on when it is prepared for as much as was confirmed, or more', async () => {
    expect((await prepareLater(depsOf(lowered((leg) => leg.output)), afterOne('25000000'), 1, signal)).ok).toBe(true)
    expect((await prepareLater(depsOf(lowered((leg) => leg.output + 1n)), afterOne('25000000'), 1, signal)).ok).toBe(true)
  })

  it('stops a leg whose prepared output is not an amount at all', async () => {
    const answer = await prepareLater(depsOf(lowered(() => undefined as never)), afterOne('25000000'), 1, signal)
    expect(answer).toEqual({ ok: false, reason: 'pays-less', retry: false })
  })

  it('stops a middle leg that is prepared for less than the next leg takes in, and lets one that still covers it go on', async () => {
    expect(await prepareLater(depsOf(lowered(() => 24_999_999n)), threeLegs(legOf(false)), 1, signal)).toEqual({ ok: false, reason: 'pays-less', retry: false })
    expect((await prepareLater(depsOf(lowered(() => 25_000_000n)), threeLegs(legOf(false, 'fake', { output: 26_000_000n })), 1, signal)).ok).toBe(true)
  })
})

describe('the terms a new quote of a later step may have', () => {
  const confirmed = { mechanism: 'swap', custody: 'time-locked', inputs: { custody: 'time-locked', timelockBlocks: 144, whoCanStop: ['provider'] } } as unknown as Leg
  const quoted = (custody: string, lock: number | null, stoppers: readonly string[], mechanism = 'swap'): Leg =>
    ({ mechanism, custody, inputs: { custody, timelockBlocks: lock, whoCanStop: stoppers } }) as unknown as Leg

  it('are the confirmed ones or better', () => {
    expect(termsNoWorse(confirmed, quoted('time-locked', 144, ['provider']))).toBe(true)
    expect(termsNoWorse(confirmed, quoted('none', 100, ['nobody']))).toBe(true)
  })

  it('are never stronger custody, a longer or lost time lock, someone new who can stop it, or another operation', () => {
    for (const worse of [quoted('custodial', 144, ['provider']), quoted('time-locked', 145, ['provider']), quoted('time-locked', null, ['provider']), quoted('time-locked', 144, ['network']), quoted('time-locked', 144, ['provider'], 'deposit')]) {
      expect(termsNoWorse(confirmed, worse)).toBe(false)
    }
  })
})
