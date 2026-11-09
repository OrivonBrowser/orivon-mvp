// What the Integrations page may do with the payment rules: read them, and set or clear one. The store checks that a rule is one it
// would read back; this adds the checks that need the browser's facts, which a store over a file cannot make. A rule can only name a
// facilitator that has a row, and can only name a shielding protocol that a facilitator the person has can shield through.

import type { PaymentRules, RuleKind } from '../../payments/rules.js'
import { PAYMENT_TYPES } from '../../payments/types.js'
import type { PaymentType } from '../../payments/types.js'
import { parseRule, SETTABLE_RULE_KINDS } from './payment-rules-store.js'
import type { PaymentRulesStore, RuleChange, RuleReplaces, RulesDoubt } from './payment-rules-store.js'
import type { SetAsideResult } from './kept-file.js'

export interface PaymentRulesSettings {
  /** The rules the person set and this version reads. The opaque rule that stands for ones it cannot read is not among them: `unread` says so. */
  readonly rules: () => PaymentRules
  /** Where the rules file holds rules this version cannot read. */
  readonly unread: () => RulesDoubt
  /** The privacy protocols a facilitator that is on can shield through; empty while none is installed. */
  readonly shielding: () => readonly string[]
  /**
   * Sets the rule of `kind` for `paymentType`, or clears it when `rule` is undefined. Every argument is a page's word and is checked here. A change that would take out a rule
   * this version cannot read answers `replaces-unread` and changes nothing; the caller asks the person, and sends it again with `replacing`.
   */
  readonly set: (paymentType: unknown, kind: unknown, rule: unknown, replacing?: boolean) => RuleChange
  /** What the change would take out of the file that this version cannot read, for the question that asks first; nothing for an argument that is not a type and a kind. */
  readonly replaces: (paymentType: unknown, kind: unknown, clearing: boolean) => RuleReplaces
  /** Moves aside a rules file this version does not read, keeping it under a name of its own, and goes on with no rules. The caller asks the person first. */
  readonly setAside: () => SetAsideResult
}

export interface PaymentRulesSettingsDeps {
  readonly store: PaymentRulesStore
  /** The ids of the facilitators that have a row, on or off. */
  readonly facilitatorIds: () => readonly string[]
  readonly shielding: () => readonly string[]
}

const isPaymentType = (value: unknown): value is PaymentType => PAYMENT_TYPES.includes(value as PaymentType)
const isKind = (value: unknown): value is RuleKind => SETTABLE_RULE_KINDS.includes(value as RuleKind)

const withoutUnread = (rules: PaymentRules): PaymentRules => ({
  ethereum: rules.ethereum.filter((rule) => rule.kind !== 'unread'),
  'bitcoin-onchain': rules['bitcoin-onchain'].filter((rule) => rule.kind !== 'unread'),
  lightning: rules.lightning.filter((rule) => rule.kind !== 'unread')
})

export function createPaymentRulesSettings (deps: PaymentRulesSettingsDeps): PaymentRulesSettings {
  return {
    rules: () => withoutUnread(deps.store.rules()),
    unread: deps.store.unread,
    setAside: deps.store.setAside,
    shielding: deps.shielding,
    replaces: (paymentType, kind, clearing) => isPaymentType(paymentType) && isKind(kind) ? deps.store.replaces(paymentType, kind, clearing) : { rules: 0, typeKept: false },
    set (paymentType, kind, rule, replacing) {
      if (!isPaymentType(paymentType) || !isKind(kind)) return 'invalid'
      const parsed = rule === undefined ? undefined : parseRule(rule)
      if (rule !== undefined && parsed?.kind !== kind) return 'invalid'
      if (parsed?.kind === 'only-facilitators') {
        const known = deps.facilitatorIds()
        if (!parsed.ids.every((id) => known.includes(id))) return 'invalid'
      }
      if (parsed?.kind === 'always-shield-through' && !deps.shielding().includes(parsed.protocol)) return 'invalid'
      return deps.store.set(paymentType, kind, parsed, replacing === true)
    }
  }
}
