// What the Payments list works out from the rules main sends, with no DOM: which rule a payment type holds, what a fee limit
// the person typed says, which facilitators a rule would name, and the words around them. The rules and the types are the
// planner's (`src/payments/`); a page reads their types and sends back plain data that main checks again.
import type { PaymentRules, Rule, RuleKind } from '../../../payments/rules.js'
import type { PaymentType } from '../../../payments/types.js'
import type { IntegrationRow } from './types.js'

export type { PaymentRules, PaymentType, Rule, RuleKind }

/** The payment types in the order the Payments list shows them. */
export const RULE_TYPES: readonly PaymentType[] = ['ethereum', 'bitcoin-onchain', 'lightning']

export const TYPE_TITLE: Readonly<Record<PaymentType, string>> = {
  ethereum: 'Ethereum payments',
  'bitcoin-onchain': 'Bitcoin on-chain',
  lightning: 'Lightning'
}

/** Fees are measured in dollars: the one currency a person can read at a glance next to a price. */
export const FEE_UNIT = 'USD'

export const RULES_INTRO = 'A rule applies to payments that leave from that kind of funds, and every rule is off until you turn it on. A route that breaks a rule is listed last, and you can pay without the rule once. Who holds your funds is what each provider states of its own routes.'
export const NO_SHIELDING = 'No shielding facilitator installed'
export const PRIVATE_PAYMENTS = 'Payments are not available in a private window.'
export const FEE_LIMIT_WORDS = 'Type the most you will spend in fees, above zero, such as 5 or 2.50.'
export const LAST_FACILITATOR_WORDS = 'Keep at least one facilitator, or turn this rule off.'

export const NEVER_CUSTODIAL = 'Never use custodial routes'
export const PREFER_LIGHTNING = 'Prefer Lightning'
export const ONLY_FACILITATORS = 'Only these facilitators'
export const SHIELD_THROUGH = 'Always shield through'

/** Where the file of rules holds rules this version cannot read, as main says it: how many of each type, and whether the whole file is in doubt. */
export interface UnreadRules {
  readonly whole: boolean
  /** The file is one this version does not read, which the person may set aside: main asks the question that does it. */
  readonly canSetAside: boolean
  /** A copy of this file was made beside it: the copies in `aside` may be of other files only, which say nothing of this one. */
  readonly copied: boolean
  /** The copies of the file kept beside it. */
  readonly aside: readonly string[]
  readonly kept: Readonly<Record<PaymentType, number>>
}

/**
 * What the card of a payment type says when rules it holds cannot be read: they are not off, so every route of the type is treated as breaking a rule, and a
 * payment is made by setting that aside once. Undefined when every rule of the type was read.
 */
export function unreadWords (unread: UnreadRules | undefined, type: PaymentType): string | undefined {
  if (unread === undefined) return undefined
  const count = unread.kept[type]
  if (unread.whole) return `Orivon could not read the file of your payment rules as a whole, so every route of ${TYPE_TITLE[type]} is treated as breaking a rule. To pay, choose to pay without the rule once.`
  if (count === 0) return undefined
  return `${String(count)} ${count === 1 ? 'rule' : 'rules'} you set for ${TYPE_TITLE[type]} cannot be read by this version, so every route of it is treated as breaking a rule. To pay, choose to pay without the rule once. Turning a rule on or off here replaces an unread one of its kind, or the rules of the type when they are kept in a form this version cannot read; Orivon asks you first.`
}

/** What the Rules part says of a file this version does not read, and of the copies kept of one: they stay where they are, and no version reads a copy there. */
export function fileWords (unread: UnreadRules | undefined): string | undefined {
  if (unread === undefined) return undefined
  if (unread.canSetAside && !unread.copied) return 'The file of your payment rules holds something this version does not read (a newer version of Orivon may have written it). It stays where it is, and every route is treated as breaking a rule. A newer version can read it; or set it aside here to go on with no rules. Setting it aside moves it to a name of its own beside it, and the rules in it stop applying here.'
  if (unread.canSetAside) return 'The file of your payment rules is not one this version reads (a newer version of Orivon may have written it). It stays where it is, with a copy beside it, and every route is treated as breaking a rule. A newer version can read it; or set it aside here to go on with no rules. Setting it aside moves it onto its copy, or to a name of its own, beside it, and the rules in it stop applying here.'
  if (unread.aside.length === 0) return undefined
  const latest = unread.aside[unread.aside.length - 1] ?? ''
  return `Orivon keeps ${unread.aside.length === 1 ? 'a copy' : `${String(unread.aside.length)} copies`} of a file of payment rules beside it, the latest ${latest}. The rules in ${unread.aside.length === 1 ? 'it' : 'them'} do not apply here. No version reads ${unread.aside.length === 1 ? 'it' : 'them'} where ${unread.aside.length === 1 ? 'it is' : 'they are'}: ${unread.aside.length === 1 ? 'it' : 'one'} can be mended by hand, or put back as rules.json while Orivon is closed, in a version of Orivon that reads it.`
}

export const SET_ASIDE_RULES_LABEL = 'Set the rules file aside'

export function ruleOf<K extends RuleKind> (rules: PaymentRules, type: PaymentType, kind: K): Extract<Rule, { kind: K }> | undefined {
  return rules[type].find((rule): rule is Extract<Rule, { kind: K }> => rule.kind === kind)
}

/** Lightning funds already travel over Lightning, so there is nothing for 'Prefer Lightning' to prefer. */
export const offersPreferLightning = (type: PaymentType): boolean => type !== 'lightning'

/** A fee limit as main reads it again (`payment-rules-store.ts` holds the same shape): dollars with up to two decimals, above zero; null for anything else. */
export function parseFeeLimit (text: string): string | null {
  const limit = text.trim()
  return /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/.test(limit) && /[1-9]/.test(limit) ? limit : null
}

/** The facilitators a new 'Only these facilitators' rule names at first: the ones that are on, or every one when none is. */
export function firstFacilitators (rows: readonly IntegrationRow[]): string[] {
  const on = rows.filter((row) => row.state === 'on' && row.turnedOff === undefined)
  return (on.length > 0 ? on : rows).map((row) => row.id)
}

/** The ids the rule names once `id` is pressed, or null when that would leave it naming none. */
export function toggledFacilitators (named: readonly string[], id: string): string[] | null {
  const next = named.includes(id) ? named.filter((each) => each !== id) : [...named, id]
  return next.length === 0 ? null : next
}

/** What a screen reader hears for a rule: 'Never use custodial routes is on for Ethereum payments'. */
export const ruleWords = (label: string, type: PaymentType, on: boolean): string => `${label} is ${on ? 'on' : 'off'} for ${TYPE_TITLE[type]}`
