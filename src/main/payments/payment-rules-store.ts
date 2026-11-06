// The rules a person sets for each payment type, kept in `payments/rules.json` of the profile folder (version 1). Read once as
// untrusted text and written whole and atomically after each change. A store built without a path keeps everything in memory,
// which is what a private session gets: payments are not available there, and a rule set in one must not outlive it.

import { mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { PaymentRules, Rule, RuleKind } from '../../payments/rules.js'
import { PAYMENT_TYPES } from '../../payments/types.js'
import type { PaymentType } from '../../payments/types.js'
import { noteStore } from '../integrations/kept-stores.js'
import { isRecord, isStoredFileBlocked, mustLeave, readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'

const FILE_VERSION = 1
const RULES_KEY = 'rules'
const WORDS = { area: 'payments', what: 'The payment rules' } as const
const MAX_FACILITATORS = 32
const MAX_ID_LENGTH = 1024

/** The kinds of rule, in the order the rules of one type are kept and shown. */
export const RULE_KINDS: readonly RuleKind[] = ['never-custodial', 'max-fee', 'prefer-lightning', 'only-facilitators', 'always-shield-through']

/** An amount in whole units with up to two decimals, the most a person can mean by a fee in a currency; `parseRule` also requires it above zero. */
const FEE_LIMIT = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/
/** The one currency a fee limit is kept in. */
export const FEE_LIMIT_UNIT = 'USD'
const PROTOCOL = /^[a-z][a-z0-9-]{0,31}$/

export type RuleChange = 'saved' | 'invalid' | 'not-saved'

export interface PaymentRulesStore {
  /** The rules in force, as a copy. */
  rules: () => PaymentRules
  /**
   * Sets the rule of `kind` for `paymentType`, or clears it when `rule` is undefined. Nothing changes unless the answer is
   * `saved`: `invalid` for a rule this store would not read back, `not-saved` when the file could not be written.
   */
  set: (paymentType: PaymentType, kind: RuleKind, rule: unknown) => RuleChange
}

export const paymentRulesPath = (userData: string): string => join(userData, 'payments', 'rules.json')

/** The rule `value` says, with only the fields this build knows, or undefined when it is not one that holds. */
export function parseRule (value: unknown): Rule | undefined {
  if (!isRecord(value)) return undefined
  switch (value.kind) {
    case 'never-custodial': return { kind: 'never-custodial' }
    case 'prefer-lightning': return { kind: 'prefer-lightning' }
    case 'max-fee': {
      const { limit, unit } = value
      // A limit of zero would break every route, because a transfer always costs something.
      return typeof limit === 'string' && FEE_LIMIT.test(limit) && /[1-9]/.test(limit) && unit === FEE_LIMIT_UNIT ? { kind: 'max-fee', limit, unit } : undefined
    }
    case 'only-facilitators': {
      const { ids } = value
      if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_FACILITATORS) return undefined
      const listed = ids as unknown[]
      const texts = listed.filter((id): id is string => typeof id === 'string' && id.length > 0 && id.length <= MAX_ID_LENGTH)
      return texts.length === listed.length && new Set(texts).size === texts.length ? { kind: 'only-facilitators', ids: texts } : undefined
    }
    case 'always-shield-through':
      return typeof value.protocol === 'string' && PROTOCOL.test(value.protocol) ? { kind: 'always-shield-through', protocol: value.protocol } : undefined
    default: return undefined
  }
}

type Lists = Record<PaymentType, Rule[]>

const emptyLists = (): Lists => ({ ethereum: [], 'bitcoin-onchain': [], lightning: [] })

const byKind = (a: Rule, b: Rule): number => RULE_KINDS.indexOf(a.kind) - RULE_KINDS.indexOf(b.kind)

/** The rules a file lists: one rule of each kind for each known type, the first that holds. A rule that does not hold is dropped and counted. */
function listsOf (file: Readonly<Record<string, unknown>>, log: Log): Lists {
  const lists = emptyLists()
  const stored = isRecord(file[RULES_KEY]) ? file[RULES_KEY] : {}
  let dropped = 0
  for (const type of PAYMENT_TYPES) {
    const list = stored[type]
    if (list === undefined) continue
    if (!Array.isArray(list)) { dropped += 1; continue }
    for (const item of list as unknown[]) {
      const rule = parseRule(item)
      if (rule === undefined || lists[type].some((held) => held.kind === rule.kind)) { dropped += 1; continue }
      lists[type].push(rule)
    }
    lists[type].sort(byKind)
  }
  if (dropped > 0) log(`[payments] ${String(dropped)} stored payment rule(s) did not hold and were dropped`)
  return lists
}

const copyOf = (lists: Lists): PaymentRules => ({
  ethereum: lists.ethereum.map(copyRule),
  'bitcoin-onchain': lists['bitcoin-onchain'].map(copyRule),
  lightning: lists.lightning.map(copyRule)
})

const copyRule = (rule: Rule): Rule => rule.kind === 'only-facilitators' ? { kind: 'only-facilitators', ids: [...rule.ids] } : { ...rule }

export interface PaymentRulesStoreOptions {
  /** Where the rules are kept, or null to keep them in memory only. */
  readonly path: string | null
  readonly log?: Log
}

export function createPaymentRulesStore (options: PaymentRulesStoreOptions): PaymentRulesStore {
  const { path } = options
  const log = options.log ?? ((message: string) => { console.warn(message) })
  let lists = emptyLists()
  /** The file is there and this build cannot use it as a whole, or could not copy it: it is left as it is, and a change is refused. Only bytes that are not JSON, copied and read back, start the rules over. */
  let blocked = false
  if (path !== null) {
    const read = readStoredFile(path, FILE_VERSION, log, { object: RULES_KEY, ownNote: true })
    if (read.kind === 'read') lists = listsOf(read.file, log)
    else noteStore(WORDS, read, 0, basename(path))
    blocked = mustLeave(read) || isStoredFileBlocked(path)
  }

  const write = (next: Lists): boolean => {
    if (path === null) return true
    if (blocked) { log('[payments] the payment rules file could not be read and is not written over'); return false }
    try {
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, rules: next }))
      return true
    } catch (error) {
      log(`[payments] the payment rules could not be saved: ${String(error)}`)
      return false
    }
  }

  return {
    rules: () => copyOf(lists),
    set (paymentType, kind, rule) {
      if (!PAYMENT_TYPES.includes(paymentType) || !RULE_KINDS.includes(kind)) return 'invalid'
      const parsed = rule === undefined ? undefined : parseRule(rule)
      if (rule !== undefined && (parsed === undefined || parsed.kind !== kind)) return 'invalid'
      const kept = lists[paymentType].filter((held) => held.kind !== kind)
      const next: Lists = { ...lists }
      next[paymentType] = (parsed === undefined ? kept : [...kept, parsed]).sort(byKind)
      if (!write(next)) return 'not-saved'
      lists = next
      return 'saved'
    }
  }
}
