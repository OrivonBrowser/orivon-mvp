import type { Leg, LegFee, PaymentAsk, PaymentType, Route } from './types.js'
import { PAYMENT_TYPES } from './types.js'
import { parseUnits } from './units.js'

/**
 * A rule a person sets for one payment type. Every rule is an allow or a deny list; none is on until the person sets it. `unread` is none of them: it stands for
 * a rule the store kept that this version cannot read, so that a rule it cannot judge refuses rather than allows. It breaks every route of its type, and only the
 * person naming it in `ignoreOnce` for one payment lifts it. A person never sets it.
 */
export type Rule =
  | { readonly kind: 'never-custodial' }
  | { readonly kind: 'max-fee'; /** A decimal in the ask's unit. */ readonly limit: string; readonly unit?: string }
  | { readonly kind: 'prefer-lightning' }
  | { readonly kind: 'only-facilitators'; readonly ids: readonly string[] }
  | { readonly kind: 'always-shield-through'; readonly protocol: string }
  | { readonly kind: 'unread' }

export type RuleKind = Rule['kind']

export const RULE_KINDS: readonly RuleKind[] = ['never-custodial', 'max-fee', 'prefer-lightning', 'only-facilitators', 'always-shield-through', 'unread']

export type PaymentRules = Readonly<Record<PaymentType, readonly Rule[]>>

export const NO_RULES: PaymentRules = Object.freeze({ ethereum: [], 'bitcoin-onchain': [], lightning: [] })

export interface RuleContext {
  readonly unit: PaymentAsk['unit']
  /** A fee's value in the ask's unit as base units, or `undefined` when it cannot be priced there. */
  readonly priceFee: (fee: LegFee) => bigint | undefined
  /** What a leg between two coins loses against their prices, in the ask's unit; `undefined` when it cannot be told, and nothing while it is within what the prices themselves may be off. */
  readonly rateLoss?: (leg: Pick<Leg, 'from' | 'to' | 'input' | 'output'>) => bigint | undefined
  /** A limit written in dollars as base units of the ask's unit, or `undefined` when the unit cannot be priced. */
  readonly fromDollars?: (dollars: string) => bigint | undefined
}

export interface RuleVerdict {
  /** The rules this route breaks and the person has not set aside. */
  readonly broken: readonly RuleKind[]
  /** The rules it breaks that `ignoreOnce` set aside, for the log. */
  readonly waived: readonly RuleKind[]
}

/** The rules of the funds that leave the wallet, never of the accept: a page cannot pick which rules apply. */
export function rulesOf(rules: PaymentRules, paymentType: PaymentType): readonly Rule[] {
  return PAYMENT_TYPES.includes(paymentType) ? (rules[paymentType] ?? []) : []
}

type CostedLeg = Pick<Leg, 'fee' | 'networkFee' | 'from' | 'to' | 'input' | 'output'>

/** What the facilitator keeps of a leg: the fee it states, or, where the coin that goes in is the one that comes out, all that does not come out when that is more. */
function keptOf(leg: CostedLeg): LegFee {
  const lost = leg.from.asset === leg.to.asset ? leg.input - leg.output : 0n
  return lost <= 0n || (leg.fee.asset.asset === leg.from.asset && leg.fee.amount >= lost) ? leg.fee : { asset: leg.from, amount: lost }
}

/** Everything a leg costs the person beside what it pays: what the facilitator keeps, and the network's fee where that does not hold it. */
export const feesOf = (leg: CostedLeg): readonly LegFee[] => leg.networkFee === undefined ? [keptOf(leg)] : [keptOf(leg), leg.networkFee]

/**
 * The route's fees summed in the ask's unit, or `undefined` when any non-zero fee cannot be priced. A fee is the facilitator's word, so a leg whose rate
 * loses more than it states counts for what it loses.
 */
export function totalFee(route: Route, context: Pick<RuleContext, 'priceFee' | 'rateLoss'>): bigint | undefined {
  let total = 0n
  for (const leg of route.legs) {
    let stated = 0n
    for (const [at, fee] of feesOf(leg).entries()) {
      if (fee.amount === 0n) continue
      const priced = context.priceFee(fee)
      if (typeof priced !== 'bigint' || priced < 0n) return undefined
      if (at === 0) stated = priced
      else total += priced
    }
    const lost = context.rateLoss?.(leg) ?? 0n
    total += lost > stated ? lost : stated
  }
  return total
}

export function usesLightning(route: Route): boolean {
  return route.legs.some((leg) => leg.mechanism === 'lightning' || leg.from.code === 'LN_0_1' || leg.to.code === 'LN_0_1')
}

function feeLimit(rule: Extract<Rule, { kind: 'max-fee' }>, context: RuleContext): bigint | undefined {
  if (rule.unit !== undefined && rule.unit !== context.unit.symbol) return rule.unit === 'USD' ? context.fromDollars?.(rule.limit) : undefined
  const parsed = parseUnits(rule.limit, context.unit.decimals)
  if (parsed.ok) return parsed.units
  return parsed.reason === 'zero' ? 0n : undefined
}

function breaks(rule: Rule, route: Route, context: RuleContext): boolean {
  switch (rule.kind) {
    case 'never-custodial':
      return route.legs.some((leg) => leg.custody === 'custodial' || leg.custody === 'network')
    case 'max-fee': {
      const limit = feeLimit(rule, context)
      const fee = totalFee(route, context)
      return limit === undefined || fee === undefined || fee > limit
    }
    case 'only-facilitators':
      return !Array.isArray(rule.ids) || route.legs.some((leg) => !rule.ids.includes(leg.facilitator))
    case 'always-shield-through':
      return typeof rule.protocol !== 'string' || rule.protocol === '' || !route.legs.some((leg) => leg.protocol === rule.protocol)
    case 'prefer-lightning':
      return false
    case 'unread':
    default:
      return true
  }
}

/**
 * Which rules a route breaks. `ignoreOnce` names rule kinds to set aside for this one call: it is a
 * parameter, not part of `PaymentRules`, so nothing can store it.
 */
export function judgeRoute(route: Route, rules: PaymentRules, context: RuleContext, ignoreOnce: readonly RuleKind[] = []): RuleVerdict {
  const broken: RuleKind[] = []
  const waived: RuleKind[] = []
  for (const rule of rulesOf(rules, route.paymentType)) {
    if (!breaks(rule, route, context)) continue
    ;(ignoreOnce.includes(rule.kind) ? waived : broken).push(rule.kind)
  }
  return { broken, waived }
}

/** Whether a prefer-lightning rule applies to a route's type and was not set aside. */
export function prefersLightning(rules: PaymentRules, paymentType: PaymentType, ignoreOnce: readonly RuleKind[] = []): boolean {
  return !ignoreOnce.includes('prefer-lightning') && rulesOf(rules, paymentType).some((rule) => rule.kind === 'prefer-lightning')
}
