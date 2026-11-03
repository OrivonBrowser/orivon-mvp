import { describe, expect, it } from 'vitest'
import type { Facilitator } from '../../../payments/facilitator.js'
import { NO_RULES } from '../../../payments/rules.js'
import type { PaymentRules } from '../../../payments/rules.js'
import { prepareLater } from '../prepare-later.js'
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

  it('is judged against the rules the person has now, and a rule set aside for this payment does not stop it', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'never-custodial' }] }
    const custodial = legOf(true, 'fake', { custody: 'custodial' })
    expect(await prepareLater(depsOf(fakeFacilitator(), rules), afterOne('25000000', custodial), 1, signal)).toEqual({ ok: false, reason: 'rule-broken', retry: false })
    expect((await prepareLater(depsOf(fakeFacilitator(), rules), { ...afterOne('25000000', custodial), waived: ['never-custodial'] }, 1, signal)).ok).toBe(true)
  })

  it('is judged again by what the facilitator prepared when that differs from what it quoted', async () => {
    const rules: PaymentRules = { ...NO_RULES, ethereum: [{ kind: 'max-fee', amount: 50n, unit: 'USD' } as never] }
    const dearer = fakeFacilitator({ prepare: async (leg, details) => ({ input: leg.input, output: leg.output, fee: { ...leg.fee, amount: 5_000n }, target: details.destination }) })
    const answer = await prepareLater(depsOf(dearer, rules), afterOne('25000000'), 1, signal)
    expect(answer.ok).toBe(false)
  })
})
