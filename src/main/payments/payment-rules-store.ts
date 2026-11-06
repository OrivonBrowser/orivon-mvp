// The rules a person sets for each payment type, kept in `payments/rules.json` of the profile folder (version 1). Read once as
// untrusted text and written whole and atomically after each change. A rule this build cannot read (one that does not hold, a second of a kind, one with a
// member it does not know), a type that holds no list, a type or a key of the file it does not know stay in the file as written through every change.
// A rule that is not read is not off: the rules of a type that keeps one, and of every type when the file as a whole is in doubt, hold one opaque rule that
// breaks every route, so that a rule this build cannot judge refuses and never allows. A file of a version or a shape this build does not read, or that
// writes a member twice, is copied beside itself and left where it is: the store is blocked, changes no rule, and holds the opaque rule in every type until the
// file is mended or the person sets it aside. Bytes that are no JSON at all are copied, the copy read back, and the store goes on with no rules. A store built
// without a path keeps everything in memory, which is what a private session gets: payments are not available there, and a rule set in one must not outlive it.

import { mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import type { PaymentRules, Rule, RuleKind } from '../../payments/rules.js'
import { RULE_KINDS } from '../../payments/rules.js'
import { PAYMENT_TYPES } from '../../payments/types.js'
import type { PaymentType } from '../../payments/types.js'
import { composeKept, NO_KEPT, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { copyBeside, isRecord, MAX_FILE_BYTES } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { rawMembers, unknownMembers } from '../integrations/unread-rows.js'
import { asideCopiesOf, copyVerified, findFile, isJson, keptWords, memberValueText, moveAsideKeeping, repeatsMember } from './kept-file.js'
import type { SetAsideResult, StoreProblem } from './kept-file.js'

const FILE_VERSION = 1
const RULES_FILE = 'rules.json'
/** What a copy of the rules file is called, followed by a time. */
export const RULES_ASIDE_PREFIX = `${RULES_FILE}.unreadable-`
const MAX_FACILITATORS = 32
const MAX_ID_LENGTH = 1024

/** The kinds of rule a person can set, in the order the rules of one type are kept and shown: every kind but the opaque one that stands for a rule not read. */
export const SETTABLE_RULE_KINDS: readonly RuleKind[] = RULE_KINDS.filter((kind) => kind !== 'unread')

/** What stands for the rules of a type this version cannot read: it breaks every route of the type, and only the person setting it aside for one payment lifts it. */
const UNREAD: Rule = Object.freeze({ kind: 'unread' })

/** An amount in whole units with up to two decimals, the most a person can mean by a fee in a currency; `parseRule` also requires it above zero. */
const FEE_LIMIT = /^(?:0|[1-9]\d{0,8})(?:\.\d{1,2})?$/
/** The one currency a fee limit is kept in. */
export const FEE_LIMIT_UNIT = 'USD'
const PROTOCOL = /^[a-z][a-z0-9-]{0,31}$/

export type RuleChange = 'saved' | 'invalid' | 'not-saved'

/** Where the file holds rules this version cannot read, for the page that shows the rules. */
export interface RulesDoubt {
  /** How many rules of each type the file keeps unread: a rule, a repeat, or a member that holds no list. */
  readonly kept: Readonly<Record<PaymentType, number>>
  /** The file as a whole is in doubt (left as it is, or with a member beside its rules): every type holds the opaque rule. */
  readonly whole: boolean
  /** The file is a file this version does not read, which the person may set aside. */
  readonly canSetAside: boolean
  /** The copies of the file kept beside it, read from the folder when asked. */
  readonly aside: readonly string[]
}

export interface PaymentRulesStore {
  /** The rules in force, as a copy: with the opaque rule `unread` last in each type that holds rules this version cannot read, and in every type when the file is in doubt as a whole. */
  rules: () => PaymentRules
  /** Where the file holds rules this version cannot read. */
  unread: () => RulesDoubt
  /**
   * Sets the rule of `kind` for `paymentType`, or clears it when `rule` is undefined. Nothing changes unless the answer is
   * `saved`: `invalid` for a rule this store would not read back, `not-saved` when the file could not be written.
   */
  set: (paymentType: PaymentType, kind: RuleKind, rule: unknown) => RuleChange
  /** The person's choice to move a file this version does not read aside, keeping it under a name of its own, and go on with no rules. */
  setAside: () => SetAsideResult
}

export const paymentRulesPath = (userData: string): string => join(userData, 'payments', 'rules.json')

/** The rule `value` says, with only the fields this build knows, or undefined when it is not one that holds. A rule a page asks for is read this way. */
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
type Layouts = Record<PaymentType, KeptLayout>

const emptyLists = (): Lists => ({ ethereum: [], 'bitcoin-onchain': [], lightning: [] })
const noLayouts = (): Layouts => ({ ethereum: NO_KEPT, 'bitcoin-onchain': NO_KEPT, lightning: NO_KEPT })

const byKind = (a: Rule, b: Rule): number => SETTABLE_RULE_KINDS.indexOf(a.kind) - SETTABLE_RULE_KINDS.indexOf(b.kind)

/** A rule of the file, read only when it says nothing this build does not know: a member it does not know may narrow what the rule means, and the rule would be applied without it. */
function readStoredRule (value: unknown): Rule | undefined {
  const rule = parseRule(value)
  if (rule === undefined || !isRecord(value)) return undefined
  const own = Object.keys(rule)
  return Object.keys(value).length === own.length && own.every((key) => Object.hasOwn(value, key)) ? rule : undefined
}

/** The words of a report when the file cannot be written over. */
export const RULES_BLOCKED_WORDS = 'Orivon cannot use its file of payment rules (it is a file this version does not read, or could not be read), so it changes no rule and writes nothing over it; every route is treated as breaking a rule until the file is mended or set aside. A newer version may read it; the rules page can set it aside.'
/** The words of a report when the file was bytes that are no JSON: a copy was kept and the store went on with no rules. */
export const RULES_ASIDE_WORDS = 'Orivon\'s file of payment rules is not a file it can read at all, so it kept a copy of it beside it and went on with no rules. The copy is read by no version: it can be mended by hand.'
/** The words of a report when the file has grown to the size it is read at and a change would pass it. */
export const RULES_FULL_WORDS = 'Orivon\'s file of payment rules is as large as it is read at, so it changes no rule until some of what it holds can be taken out.'

/** How a list of the rules of one type is read and written: one rule of each kind holds, and a second of a kind, or a rule with a member this build does not know, is kept, not read. */
const ruleShape: KeptShape<Rule> = {
  read: readStoredRule,
  keyOf: (rule) => rule.kind,
  nameOf: (value) => isRecord(value) && typeof value['kind'] === 'string' ? value['kind'] : undefined,
  write: (rule) => JSON.stringify(rule)
}

interface Opened {
  readonly lists: Lists
  readonly layouts: Layouts
  /** The members of a known type that hold no list, as written: kept until the person sets a rule of that type. */
  readonly junk: ReadonlyMap<PaymentType, string>
  /** The members of `rules` that are no known type, as written, by key. */
  readonly rest: ReadonlyMap<string, string>
  /** The members of the file beyond `version` and `rules`, as written. */
  readonly top: string
}

/** What the file `text` holds, once it is known to be a version 1 file whose `rules` is an object or is missing. */
function openRules (file: Readonly<Record<string, unknown>>, text: string): Opened {
  const lists = emptyLists()
  const layouts = noLayouts()
  const junk = new Map<PaymentType, string>()
  const rest = new Map<string, string>()
  const stored = isRecord(file['rules']) ? file['rules'] : {}
  const own = rawMembers(text)?.findLast((member) => member.key === 'rules')
  const inside = own === undefined ? [] : rawMembers(memberValueText(own.member)) ?? []
  for (const { key, member } of inside) {
    const type = PAYMENT_TYPES.find((each) => each === key)
    if (type === undefined) rest.set(key, member)
    else if (!Array.isArray(stored[type])) junk.set(type, member)
    else {
      const { records, layout } = scanKept(ruleShape, writtenList(stored[type] as unknown[], `{"x":${memberValueText(member)}}`, 'x'), '')
      lists[type] = records.sort(byKind)
      layouts[type] = layout
      junk.delete(type)
    }
  }
  return { lists, layouts, junk, rest, top: unknownMembers(undefined, text, new Set(['version', 'rules'])) }
}

/** How many members of the file are kept as it has them: rules, repeats, types and keys this build does not read. */
const keptIn = (opened: Pick<Opened, 'layouts' | 'junk' | 'rest'>): number => PAYMENT_TYPES.reduce((count, type) => count + opened.layouts[type].kept.length, opened.junk.size + opened.rest.size)

/** Whether the file writes `rules`, or a type inside it, more than once. */
function repeatsMemberOf (text: string): boolean {
  if (repeatsMember(text)) return true
  const own = rawMembers(text)?.findLast((member) => member.key === 'rules')
  return own !== undefined && repeatsMember(memberValueText(own.member))
}

const copyOf = (lists: Lists): PaymentRules => ({
  ethereum: lists.ethereum.map(copyRule),
  'bitcoin-onchain': lists['bitcoin-onchain'].map(copyRule),
  lightning: lists.lightning.map(copyRule)
})

const copyRule = (rule: Rule): Rule => rule.kind === 'only-facilitators' ? { kind: 'only-facilitators', ids: [...rule.ids] } : { ...rule }


type Judged = { readonly kind: 'foreign', readonly why: string, readonly code: string } | { readonly kind: 'ok', readonly file: Readonly<Record<string, unknown>> }

/** Whether the text, which is JSON, is a rules file of this version that can be taken up, or why it stays where it is. */
function judge (text: string): Judged {
  const file: unknown = JSON.parse(text)
  if (!isRecord(file) || file['version'] !== FILE_VERSION) return { kind: 'foreign', why: 'the payment rules file is not a version this version reads, so it is left as it is', code: 'rules-foreign' }
  // Rules in a form this build does not read are neither used nor written over, since the first change would replace them.
  if (file['rules'] !== undefined && !isRecord(file['rules'])) return { kind: 'foreign', why: 'the payment rules are in a form this version does not read, so the file is left as it is', code: 'rules-unreadable-form' }
  // A member written twice reads as its last, and the first would be gone at the first change.
  if (repeatsMemberOf(text)) return { kind: 'foreign', why: 'the payment rules file writes a member twice, so it is left as it is', code: 'rules-repeated-member' }
  return { kind: 'ok', file }
}

export interface PaymentRulesStoreOptions {
  /** Where the rules are kept, or null to keep them in memory only. */
  readonly path: string | null
  readonly log?: Log
  /** Told what a report is to say: how many records the file keeps as it has them, that it is blocked, copied, or full. */
  readonly noteProblem?: (problem: StoreProblem) => void
  /** The clock a copy is named by. */
  readonly now?: () => number
}

export function createPaymentRulesStore (options: PaymentRulesStoreOptions): PaymentRulesStore {
  const { path } = options
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const note = (summary: string, code: string, detail: string): void => { options.noteProblem?.({ summary, code, detail }) }
  let lists = emptyLists()
  let layouts = noLayouts()
  let junk: ReadonlyMap<PaymentType, string> = new Map()
  let rest: ReadonlyMap<string, string> = new Map()
  let top = ''
  /** Set when the file is there and this version cannot use it: `foreign` is a file the person may set aside. */
  let blocked: { readonly why: string, readonly foreign: boolean } | undefined
  const copies = (): string[] => asideCopiesOf(path === null ? undefined : dirname(path), RULES_ASIDE_PREFIX)

  const block = (why: string, code: string, foreign: boolean): void => {
    blocked = { why, foreign }
    log(`[payments] ${why}`)
    note(RULES_BLOCKED_WORDS, code, why)
  }
  /** A file this version does not read stays where it is, with a copy beside it when one can be made, and the person may set it aside. */
  const foreign = (why: string, code: string): void => {
    if (path !== null) {
      try { copyBeside(path, RULES_ASIDE_PREFIX, String(now())) } catch (error) { log(`[payments] no copy of the payment rules file could be kept: ${(error as Error).message}`) }
    }
    block(why, code, true)
  }

  function load (): void {
    if (path === null) return
    const found = findFile(path, MAX_FILE_BYTES, 'the payment rules file')
    if (found.kind === 'absent') return
    if (found.kind === 'unusable') {
      if (found.code === 'too-large') foreign(`${found.why}, so it is left as it is`, 'rules-too-large')
      else block(`${found.why}, so it is left as it is`, 'rules-unreadable', false)
      return
    }
    if (!isJson(found.text)) {
      try {
        const copy = copyVerified(path, RULES_ASIDE_PREFIX, now())
        log(`[payments] the payment rules file is not JSON, and a copy of it is kept as ${copy}`)
        note(RULES_ASIDE_WORDS, 'rules-set-aside', copy)
      } catch (error) {
        block(`the payment rules file is not JSON and no copy of it could be kept: ${(error as Error).message}`, 'rules-not-copied', false)
      }
      return
    }
    const judged = judge(found.text)
    if (judged.kind === 'foreign') return foreign(judged.why, judged.code)
    const file = judged.file
    const opened = openRules(file, found.text)
    lists = opened.lists
    layouts = opened.layouts
    junk = opened.junk
    rest = opened.rest
    top = opened.top
    const count = keptIn(opened)
    if (count > 0) {
      log(`[payments] ${String(count)} records of the payment rules file cannot be read by this version and are kept as the file has them`)
      note(keptWords('Orivon\'s file of payment rules', count), 'kept-records', RULES_FILE)
    }
  }
  load()

  /** Writes the file for `next`, and takes up what it keeps once it is on disk. False when it could not be written, and nothing changed. */
  const write = (next: Lists, nextLayouts: Layouts, nextJunk: ReadonlyMap<PaymentType, string>): boolean => {
    if (path === null) return true
    if (blocked !== undefined) {
      log('[payments] the payment rules file cannot be used and is not written over')
      note(RULES_BLOCKED_WORDS, 'rules-blocked', blocked.why)
      return false
    }
    try {
      const composed = PAYMENT_TYPES.map((type) => ({ type, ...composeKept(ruleShape, next[type], nextLayouts[type]) }))
      const members = [
        ...composed.map(({ type, parts }) => nextJunk.get(type) ?? `${JSON.stringify(type)}:[${parts.join(',')}]`),
        ...rest.values()
      ]
      const text = `{"version":${String(FILE_VERSION)},"rules":{${members.join(',')}}${top === '' ? '' : `,${top}`}}`
      if (Buffer.byteLength(text) > MAX_FILE_BYTES) {
        log('[payments] the payment rules file is as large as it is read at, so no rule is changed')
        note(RULES_FULL_WORDS, 'rules-full', `${String(Buffer.byteLength(text))} bytes`)
        return false
      }
      mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, text)
      layouts = { ...layouts, ...Object.fromEntries(composed.map(({ type, layout }) => [type, layout])) }
      return true
    } catch (error) {
      log(`[payments] the payment rules could not be saved: ${String(error)}`)
      return false
    }
  }

  /** The whole file is in doubt: left as it is, or with a member beside its rules that may be a rule for every type. */
  const whole = (): boolean => blocked !== undefined || top !== ''
  /** How many members of a type the file keeps as it has them, which is how many rules of it this version cannot read. */
  const unreadIn = (type: PaymentType): number => layouts[type].kept.length + (junk.has(type) ? 1 : 0)
  const withDoubt = (type: PaymentType, list: readonly Rule[]): readonly Rule[] => whole() || unreadIn(type) > 0 ? [...list, UNREAD] : list

  return {
    rules () {
      const held = copyOf(lists)
      return { ethereum: withDoubt('ethereum', held.ethereum), 'bitcoin-onchain': withDoubt('bitcoin-onchain', held['bitcoin-onchain']), lightning: withDoubt('lightning', held.lightning) }
    },
    unread: () => ({ whole: whole(), canSetAside: blocked?.foreign === true, aside: copies(), kept: { ethereum: unreadIn('ethereum'), 'bitcoin-onchain': unreadIn('bitcoin-onchain'), lightning: unreadIn('lightning') } }),
    set (paymentType, kind, rule) {
      if (!PAYMENT_TYPES.includes(paymentType) || !SETTABLE_RULE_KINDS.includes(kind)) return 'invalid'
      const parsed = rule === undefined ? undefined : parseRule(rule)
      if (rule !== undefined && (parsed === undefined || parsed.kind !== kind)) return 'invalid'
      const kept = lists[paymentType].filter((held) => held.kind !== kind)
      const next: Lists = { ...lists }
      next[paymentType] = (parsed === undefined ? kept : [...kept, parsed]).sort(byKind)
      // A rule of this kind chosen or cleared is the answer for the kind: what the file repeats of it, or holds of it in a form this build does not read, goes with it,
      // since it would come back as the rule in force at the next start. A rule of a kind this build does not know stays.
      const layout = layouts[paymentType]
      const nextLayouts: Layouts = { ...layouts, [paymentType]: { ...layout, kept: layout.kept.filter((each) => each.name !== kind) } }
      const nextJunk = parsed === undefined || !junk.has(paymentType) ? junk : new Map([...junk].filter(([type]) => type !== paymentType))
      if (!write(next, nextLayouts, nextJunk)) return 'not-saved'
      lists = next
      junk = nextJunk
      return 'saved'
    },
    setAside () {
      if (path === null || blocked?.foreign !== true) return { ok: false, reason: 'not-blocked' }
      const found = findFile(path, MAX_FILE_BYTES, 'the payment rules file')
      if (found.kind === 'absent' || (found.kind === 'unusable' && found.code === 'unreadable')) return { ok: false, reason: 'not-moved' }
      // The file was mended since: it is taken up as it now is, and nothing is moved.
      if (found.kind === 'text' && isJson(found.text) && judge(found.text).kind === 'ok') {
        blocked = undefined
        load()
        return { ok: false, reason: 'not-blocked' }
      }
      try {
        const copy = moveAsideKeeping(dirname(path), basename(path), RULES_ASIDE_PREFIX, copies(), now())
        lists = emptyLists()
        layouts = noLayouts()
        junk = new Map()
        rest = new Map()
        top = ''
        blocked = undefined
        log(`[payments] the payment rules file was set aside by the person and is kept as ${copy}`)
        return { ok: true, copy }
      } catch (error) {
        log(`[payments] the payment rules file could not be set aside: ${(error as Error).message}`)
        return { ok: false, reason: 'not-moved' }
      }
    }
  }
}
