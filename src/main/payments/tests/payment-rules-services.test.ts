import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { rankRoutes } from '../../../payments/rank.js'
import { leg, route } from '../../../payments/tests/fixtures.js'
import type { Route } from '../../../payments/types.js'
import { emptyTriageState } from '../../../wallet/address-groups.js'
import { PAYMENT_KEY } from '../facilitator-registry.js'
import { createPaymentsServices } from '../payments-subsystem.js'
import type { PaymentsOptions, PaymentsServices } from '../payments-subsystem.js'
import { createPaymentRulesStore, paymentRulesPath } from '../payment-rules-store.js'

const row = (id: string, order: number, state: IntegrationEntry['state'] = 'on'): IntegrationEntry =>
  ({ id, type: 'payment', key: PAYMENT_KEY, builtIn: true, name: id, scope: 'browser', state, order, installedAt: 0 })

function over (entries: () => readonly IntegrationEntry[], path: string | null = null, extra: Partial<PaymentsOptions> = {}): PaymentsServices {
  return createPaymentsServices({
    privateSession: false,
    entries,
    callInternal: () => undefined,
    provenRead: () => undefined,
    broadcastSigned: () => undefined,
    money: () => undefined,
    readers: () => undefined,
    triage: emptyTriageState,
    testNetworks: () => false,
    receiptsProvable: () => true,
    now: () => 1_800_000_000_000,
    monotonic: () => 0,
    rules: createPaymentRulesStore({ path, log: () => {} }),
    ...extra
  })
}

const ranking = { unit: { symbol: 'USD', decimals: 2 }, priceFee: (fee: { amount: bigint }) => fee.amount }
const cheapButCustodial = route([leg({ facilitator: 'builtin:direct-transfer', custody: 'custodial', fee: { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 1n } })], { id: 'custodial' })
const dearButSelfCustody = route([leg({ facilitator: 'builtin:direct-transfer', custody: 'none', fee: { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 9n } })], { id: 'self-custody' })
const other = route([leg({ facilitator: 'builtin:other', custody: 'none', fee: { asset: { code: 'ETH_0_1', asset: 'ETH' }, amount: 5n } })], { id: 'other' })

/** The order a payment sheet shows the routes in: the planner's ranking over what the services say. */
const sheet = (services: PaymentsServices, routes: readonly Route[]): string[] =>
  rankRoutes(routes, { priority: services.priority(), rules: services.rules(), rule: ranking as never }).map((ranked) => ranked.route.id)

describe('the payment sheet honours the rules and the order the person set', () => {
  const entries = [row('builtin:direct-transfer', 0), row('builtin:other', 1)]

  it('ranks by fee while the person set no rule, and a rule that a route breaks puts it after the routes that keep it', () => {
    const services = over(() => entries)
    expect(sheet(services, [dearButSelfCustody, cheapButCustodial])).toEqual(['custodial', 'self-custody'])
    expect(services.ruleSettings.set('ethereum', 'never-custodial', { kind: 'never-custodial' })).toBe('saved')
    expect(sheet(services, [cheapButCustodial, dearButSelfCustody])).toEqual(['self-custody', 'custodial'])
    expect(rankRoutes([cheapButCustodial], { priority: [], rules: services.rules(), rule: ranking as never })[0]?.verdict.broken).toEqual(['never-custodial'])
  })

  it('judges a route by the rules of the funds that leave, so another type\'s rule changes nothing', () => {
    const services = over(() => entries)
    services.ruleSettings.set('bitcoin-onchain', 'never-custodial', { kind: 'never-custodial' })
    expect(sheet(services, [dearButSelfCustody, cheapButCustodial])).toEqual(['custodial', 'self-custody'])
  })

  it('reads the rules a profile kept, after a restart, and a rule cleared since is not read', () => {
    const path = paymentRulesPath(mkdtempSync(join(tmpdir(), 'orivon-payment-sheet-')))
    over(() => entries, path).ruleSettings.set('ethereum', 'never-custodial', { kind: 'never-custodial' })
    const restarted = over(() => entries, path)
    expect(sheet(restarted, [cheapButCustodial, dearButSelfCustody])).toEqual(['self-custody', 'custodial'])
    restarted.ruleSettings.set('ethereum', 'never-custodial', undefined)
    expect(sheet(over(() => entries, path), [dearButSelfCustody, cheapButCustodial])).toEqual(['custodial', 'self-custody'])
  })

  it('prefers the facilitator the person put first, and follows the registry when they put another first', () => {
    let order = entries
    const services = over(() => order)
    expect(services.priority()).toEqual(['builtin:direct-transfer', 'builtin:other'])
    expect(sheet(services, [other, dearButSelfCustody])).toEqual(['self-custody', 'other'])
    order = [row('builtin:other', 0), row('builtin:direct-transfer', 1)]
    expect(services.priority()).toEqual(['builtin:other', 'builtin:direct-transfer'])
    expect(sheet(services, [dearButSelfCustody, other])).toEqual(['other', 'self-custody'])
  })

  it('keeps a facilitator that is off in the person\'s order, so turning it on again puts it where it was', () => {
    expect(over(() => [row('builtin:direct-transfer', 0, 'off'), row('builtin:other', 1)]).priority()).toEqual(['builtin:direct-transfer', 'builtin:other'])
  })

  it('names no facilitator in a private session, and keeps nothing to disk', () => {
    const services = over(() => entries, null, { privateSession: true })
    expect(services.priority()).toEqual([])
    expect(services.ruleSettings.set('ethereum', 'never-custodial', { kind: 'never-custodial' })).toBe('saved')
  })
})

describe('the rules a person can set by what is installed', () => {
  it('can name a facilitator that has a row, on or off, and no other', () => {
    const services = over(() => [row('builtin:direct-transfer', 0), row('builtin:other', 1, 'off')])
    expect(services.ruleSettings.set('lightning', 'only-facilitators', { kind: 'only-facilitators', ids: ['builtin:other'] })).toBe('saved')
    expect(services.ruleSettings.set('lightning', 'only-facilitators', { kind: 'only-facilitators', ids: ['builtin:nobody'] })).toBe('invalid')
    expect(services.rules().lightning).toEqual([{ kind: 'only-facilitators', ids: ['builtin:other'] }])
  })

  it('can shield through no protocol in this build, where no facilitator offers one', () => {
    const services = over(() => [row('builtin:direct-transfer', 0)])
    expect(services.ruleSettings.shielding()).toEqual([])
    expect(services.ruleSettings.set('ethereum', 'always-shield-through', { kind: 'always-shield-through', protocol: 'railgun' })).toBe('invalid')
    expect(services.rules().ethereum).toEqual([])
  })
})
