// The rules a person sets for each payment type, kept in `payments/rules.json` of the profile folder (version 1). Read once as
// untrusted text and written whole and atomically after each change. A rule this build cannot read (one that does not hold, a second of a kind, one with a
// member it does not know), a type that holds no list, a type or a key of the file it does not know stay in the file as written through every change.
// A rule that is not read is not off: the rules of a type that keeps one, and of every type when the file as a whole is in doubt, hold one opaque rule that
// breaks every route, so that a rule this build cannot judge refuses and never allows. A file of a version or a shape this build does not read, or that
// writes a member twice, is copied beside itself and left where it is: the store is blocked, changes no rule, and holds the opaque rule in every type until the
// file is mended or the person sets it aside. Bytes that are no JSON at all are copied, the copy read back, and the store goes on with no rules. A store built
// without a path keeps everything in memory, which is what a private session gets: payments are not available there, and a rule set in one must not outlive it.

import { existsSync, mkdirSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import type { PaymentRules, Rule, RuleKind } from '../../payments/rules.js'
import { RULE_KINDS } from '../../payments/rules.js'
import { PAYMENT_TYPES } from '../../payments/types.js'
import type { PaymentType } from '../../payments/types.js'
import { composeKept, NO_KEPT, scanKept, writtenList } from '../integrations/kept-list.js'
import type { KeptLayout, KeptShape } from '../integrations/kept-list.js'
import { copyOfUnusable, corruptCopiesOf, isRecord, isStoredFileBlocked, markStoredFileBlocked, MAX_FILE_BYTES } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { rawMembers, unknownMembers } from '../integrations/unread-rows.js'
import { asideCopiesOf, findFile, isJson, keptWords, memberValueText, moveAsideKeeping, oldestFirst, repeatsMember } from './kept-file.js'
import type { SetAsideResult, StoreProblem } from './kept-file.js'

const FILE_VERSION = 1
const RULES_FILE = 'rules.json'
/** What the rules file is renamed to when the person sets it aside, followed by a time. The copies made when a file is read and cannot be used are the shared copier's (`corruptCopiesOf`). */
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

/** `replaces-unread`: the change would take out something of the file this version cannot read, and nothing changed because the person was not asked. */
export type RuleChange = 'saved' | 'invalid' | 'not-saved' | 'replaces-unread'

/** What a change of one rule would take out of the file that this version cannot read: the rules of that kind it keeps, and the type's member that holds no list. */
export interface RuleReplaces {
  readonly rules: number
  readonly typeKept: boolean
}

/** Where the file holds rules this version cannot read, for the page that shows the rules. */
export interface RulesDoubt {
  /** How many rules of each type the file keeps unread: a rule, a repeat, or a member that holds no list. */
  readonly kept: Readonly<Record<PaymentType, number>>
  /** The file as a whole is in doubt (left as it is, or with a member beside its rules): every type holds the opaque rule. */
  readonly whole: boolean
  /** The file is one this version does not read, or has a member beside its rules that it does not know: the person may set it aside. */
  readonly canSetAside: boolean
  /** A copy of this file was made beside it, so the file can be put back over it: the copies in `aside` may be of other files only. */
  readonly copied: boolean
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
   * `saved`: `invalid` for a rule this store would not read back, `not-saved` when the file could not be written, and `replaces-unread`
   * when the change would take out a rule this version cannot read (`replaces` says what) and `replacing` is not true: the person is asked first.
   */
  set: (paymentType: PaymentType, kind: RuleKind, rule: unknown, replacing?: boolean) => RuleChange
  /** What setting (or, with `clearing`, clearing) the rule of `kind` for `paymentType` takes out of the file that this version cannot read. */
  replaces: (paymentType: PaymentType, kind: RuleKind, clearing: boolean) => RuleReplaces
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

/** `rule` naming each facilitator by the id it has now: one that moved from the browser into a packet keeps the person's rule about it. */
function renamedRule (rule: Rule, renamed: ReadonlyMap<string, string>): Rule {
  return rule.kind === 'only-facilitators' ? { kind: rule.kind, ids: [...new Set(rule.ids.map((id) => renamed.get(id) ?? id))] } : rule
}

/** Why the file cannot be used, in the words of a report. */
type Cause = 'form' | 'unread' | 'too-large' | 'not-json' | 'earlier'
const CAUSE_WORDS: Readonly<Record<Cause, string>> = {
  form: 'is of a version or a form this build does not read, which a newer version of Orivon may have written',
  unread: 'could not be read, which a restart may mend',
  'too-large': 'is too large to read',
  'not-json': 'is not JSON',
  earlier: 'could be neither read nor copied earlier in this run'
}

/** The words of a report when the file cannot be used: it stays as it is, no rule changes, and every route breaks the opaque rule until the file is mended or set aside. */
export const blockedWords = (cause: Cause, copied: boolean, canSetAside: boolean): string =>
  `The payment rules: the file ${CAUSE_WORDS[cause]}; ${copied ? 'a copy was kept beside it' : 'no copy could be kept'}, and the file is left as it is, so no rule is changed. Every route is treated as breaking a rule (an opaque rule that no route passes) until the file is mended${canSetAside ? ' or the rules page sets it aside' : ''}.`

/** The words of a report when the file was bytes that are no JSON: a copy was kept and the store went on with no rules. */
export const RULES_ASIDE_WORDS = 'Orivon\'s file of payment rules is not a file it can read at all, so it kept a copy of it beside it and went on with no rules. The copy is read by no version: it can be mended by hand.'
/** The words of a report when the file holds a member beside its rules that this version does not know. */
export const RULES_BESIDE_WORDS = 'Orivon\'s file of payment rules has a member beside its rules that this version does not know, which may be a rule for every payment type, so every route is treated as breaking a rule (an opaque rule that no route passes). The file stays where it is until the rules page sets it aside.'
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

/** What the file `text` holds, once `judge` has seen it is a version 1 file whose `rules` is an object. */
function openRules (file: Readonly<Record<string, unknown>>, text: string, renamed: ReadonlyMap<string, string>): Opened {
  const lists = emptyLists()
  const layouts = noLayouts()
  const junk = new Map<PaymentType, string>()
  const rest = new Map<string, string>()
  const stored = file['rules'] as Readonly<Record<string, unknown>>
  const own = rawMembers(text)?.findLast((member) => member.key === 'rules')
  const inside = own === undefined ? [] : rawMembers(memberValueText(own.member)) ?? []
  for (const { key, member } of inside) {
    const type = PAYMENT_TYPES.find((each) => each === key)
    if (type === undefined) rest.set(key, member)
    else if (!Array.isArray(stored[type])) junk.set(type, member)
    else {
      const { records, layout } = scanKept(ruleShape, writtenList(stored[type] as unknown[], `{"x":${memberValueText(member)}}`, 'x'), '')
      lists[type] = records.map((rule) => renamedRule(rule, renamed)).sort(byKind)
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


type Judged = { readonly kind: 'foreign', readonly why: string } | { readonly kind: 'ok', readonly file: Readonly<Record<string, unknown>> }

/** Whether the text, which is JSON, is a rules file of this version that can be taken up, or why it stays where it is. */
function judge (text: string): Judged {
  const file: unknown = JSON.parse(text)
  if (!isRecord(file) || file['version'] !== FILE_VERSION) return { kind: 'foreign', why: 'the payment rules file is not a version this version reads, so it is left as it is' }
  // A file with no rules object is not a file this build wrote, and one with rules in another form is not read: neither is used or written over, since the first change would replace it.
  if (!isRecord(file['rules'])) return { kind: 'foreign', why: 'the payment rules are in a form this version does not read, so the file is left as it is' }
  // A member written twice reads as its last, and the first would be gone at the first change.
  if (repeatsMemberOf(text)) return { kind: 'foreign', why: 'the payment rules file writes a member twice, so it is left as it is' }
  return { kind: 'ok', file }
}

export interface PaymentRulesStoreOptions {
  /** Where the rules are kept, or null to keep them in memory only. */
  readonly path: string | null
  readonly log?: Log
  /** Told what a report is to say: how many records the file keeps as it has them, that it is blocked, copied, or full. Without it the problems path of a report is told, under the area `payments`. */
  readonly noteProblem?: (problem: StoreProblem) => void
  /** The clock a copy is named by. */
  readonly now?: () => number
  /** The facilitators that have another id than the file may name, by the earlier id. A rule is written with the new ids at its next change. */
  readonly renamed?: ReadonlyMap<string, string>
}

export function createPaymentRulesStore (options: PaymentRulesStoreOptions): PaymentRulesStore {
  const { path } = options
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const now = options.now ?? Date.now
  const renamed = options.renamed ?? new Map<string, string>()
  const told = options.noteProblem ?? ((problem: StoreProblem): void => { noteProblem({ area: 'payments', ...problem }) })
  /** One note a state, with the name of the file as its detail. */
  const note = (summary: string, code: string): void => { told({ summary, code, detail: RULES_FILE }) }
  let lists = emptyLists()
  let layouts = noLayouts()
  let junk: ReadonlyMap<PaymentType, string> = new Map()
  let rest: ReadonlyMap<string, string> = new Map()
  let top = ''
  /** Set when the file is there and this version cannot use it: `foreign` is a file the person may set aside. */
  let blocked: { readonly why: string, readonly foreign: boolean, readonly copied: boolean } | undefined
  /** The copies beside the file: the ones made when it was read and could not be used, and the one the person's set-aside moved. */
  const copies = (): string[] => path === null ? [] : oldestFirst(dirname(path), [...corruptCopiesOf(path).map((copy) => basename(copy)), ...asideCopiesOf(dirname(path), RULES_ASIDE_PREFIX)])

  /** The file stays where it is and every type holds the opaque rule. `lost` is a file that could be neither read nor copied: the run remembers it, also once the file is mended. */
  const block = (why: string, cause: Cause, foreign: boolean, copied: boolean, lost: boolean): void => {
    blocked = { why, foreign, copied }
    if (lost && path !== null) markStoredFileBlocked(path)
    log(`[payments] ${why}`)
    note(blockedWords(cause, copied, foreign), 'blocked')
  }
  /** A file this version does not read stays where it is, with a copy beside it when one can be made, and the person may set it aside. */
  const foreign = (why: string, cause: Cause): void => {
    let copied = false
    if (path !== null) {
      try {
        copyOfUnusable(path)
        copied = true
      } catch (error) {
        log(`[payments] no copy of the payment rules file could be kept: ${(error as Error).message}`)
      }
    }
    block(why, cause, true, copied, !copied)
  }

  function read (): void {
    if (path === null) return
    const found = findFile(path, MAX_FILE_BYTES, 'the payment rules file')
    if (found.kind === 'absent') return
    if (found.kind === 'unusable') {
      if (found.code === 'too-large') foreign(`${found.why}, so it is left as it is`, 'too-large')
      else block(`${found.why}, so it is left as it is`, 'unread', false, false, true)
      return
    }
    if (!isJson(found.text)) {
      try {
        copyOfUnusable(path)
        log('[payments] the payment rules file is not JSON; a copy is kept beside it')
        note(RULES_ASIDE_WORDS, 'set-aside')
      } catch (error) {
        block(`the payment rules file is not JSON and no copy of it could be kept: ${(error as Error).message}`, 'not-json', false, false, true)
      }
      return
    }
    const judged = judge(found.text)
    if (judged.kind === 'foreign') return foreign(judged.why, 'form')
    const file = judged.file
    const opened = openRules(file, found.text, renamed)
    lists = opened.lists
    layouts = opened.layouts
    junk = opened.junk
    rest = opened.rest
    top = opened.top
    const count = keptIn(opened)
    if (count > 0) {
      log(`[payments] ${String(count)} records of the payment rules file cannot be read by this version and are kept as the file has them`)
      note(keptWords('Orivon\'s file of payment rules', count), 'kept-records')
    }
    if (top !== '') {
      log('[payments] the payment rules file has a member beside its rules that this version does not know, so every route is treated as breaking a rule')
      note(RULES_BESIDE_WORDS, 'member-beside-rules')
    }
  }
  /** Reads the file, and then holds it as it is when an earlier read of this run could neither read nor copy it, whatever it says now. */
  function load (): void {
    read()
    if (path !== null && blocked === undefined && existsSync(path) && isStoredFileBlocked(path)) block('the payment rules file could be neither read nor copied earlier in this run, so it is left as it is', 'earlier', false, false, false)
  }
  load()

  /** Writes the file for `next`, and takes up what it keeps once it is on disk. False when it could not be written, and nothing changed. */
  const write = (next: Lists, nextLayouts: Layouts, nextJunk: ReadonlyMap<PaymentType, string>): boolean => {
    if (path === null) return true
    if (blocked !== undefined) {
      log('[payments] the payment rules file cannot be used and is not written over')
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
        note(RULES_FULL_WORDS, 'rules-full')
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
  /** The file is one the person may move aside: a file this version does not read, or one with a member beside its rules (it is read, and no rule can be set that outweighs the member). */
  const canMove = (): boolean => blocked?.foreign === true || top !== ''
  /** How many members of a type the file keeps as it has them, which is how many rules of it this version cannot read. */
  const unreadIn = (type: PaymentType): number => layouts[type].kept.length + (junk.has(type) ? 1 : 0)
  const withDoubt = (type: PaymentType, list: readonly Rule[]): readonly Rule[] => whole() || unreadIn(type) > 0 ? [...list, UNREAD] : list

  /** Whether `text`, which is JSON, is a file this version reads whole now: one of its version and form, and with no member beside its rules when none was blocking it. */
  const mended = (text: string): boolean => {
    const judged = judge(text)
    return judged.kind === 'ok' && (blocked?.foreign === true || openRules(judged.file, text, renamed).top === '')
  }

  const replaces = (paymentType: PaymentType, kind: RuleKind, clearing: boolean): RuleReplaces => ({
    rules: layouts[paymentType].kept.filter((each) => each.name === kind).length,
    // A clear leaves a type kept as written alone: only a rule set in it takes its place.
    typeKept: !clearing && junk.has(paymentType)
  })

  return {
    rules () {
      const held = copyOf(lists)
      return { ethereum: withDoubt('ethereum', held.ethereum), 'bitcoin-onchain': withDoubt('bitcoin-onchain', held['bitcoin-onchain']), lightning: withDoubt('lightning', held.lightning) }
    },
    unread: () => ({ whole: whole(), canSetAside: canMove(), copied: blocked?.copied === true, aside: copies(), kept: { ethereum: unreadIn('ethereum'), 'bitcoin-onchain': unreadIn('bitcoin-onchain'), lightning: unreadIn('lightning') } }),
    replaces,
    set (paymentType, kind, rule, replacing = false) {
      if (!PAYMENT_TYPES.includes(paymentType) || !SETTABLE_RULE_KINDS.includes(kind)) return 'invalid'
      const parsed = rule === undefined ? undefined : parseRule(rule)
      if (rule !== undefined && (parsed === undefined || parsed.kind !== kind)) return 'invalid'
      const taken = replaces(paymentType, kind, parsed === undefined)
      if (!replacing && (taken.rules > 0 || taken.typeKept)) return 'replaces-unread'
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
      if (path === null || !canMove()) return { ok: false, reason: 'not-blocked' }
      const found = findFile(path, MAX_FILE_BYTES, 'the payment rules file')
      if (found.kind === 'absent' || (found.kind === 'unusable' && found.code === 'unreadable')) return { ok: false, reason: 'not-moved' }
      // The file was mended since: it is taken up as it now is, and nothing is moved.
      if (found.kind === 'text' && isJson(found.text) && mended(found.text)) {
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
