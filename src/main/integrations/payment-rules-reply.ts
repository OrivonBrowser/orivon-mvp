// What the Payments list's rules request answers, and the questions main asks before the rules file this version does not read is moved aside and before a rule it cannot read is replaced.
import type { PaymentRulesSettings } from '../payments/payment-rules-settings.js'
import type { RuleReplaces } from '../payments/payment-rules-store.js'
import type { RuleKind } from '../../payments/rules.js'
import type { PaymentType } from '../../payments/types.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'

/** The rules the page may draw, and, only when the file holds rules this version cannot read, where it does. */
export function paymentRulesReply (settings: PaymentRulesSettings) {
  const unread = settings.unread()
  const doubt = unread.whole || unread.aside.length > 0 || Object.values(unread.kept).some((count) => count > 0)
  const answer = { ok: true as const, rules: settings.rules(), shielding: settings.shielding(), ...(doubt ? { unread } : {}) }
  return answer
}

/** The button of the question that moves the rules file aside. */
export const SET_ASIDE_BUTTON = 1

/** The question before the rules file this version does not read is moved aside: the rules in it stop applying, and the person is told where the copy is kept. */
export function setAsideRulesQuestion (): QuestionSpec {
  return {
    kind: 'confirm',
    title: 'Set the payment rules file aside?',
    message: 'The file that holds your payment rules is not one this version of Orivon reads in full. Setting it aside moves it, as it is, onto the copy that Orivon kept of it (rules.json.corrupt in the payments folder of your profile), or to a name of its own there (rules.json.unreadable- and a time) when no copy was kept, and none of the rules in it apply here. Until then every route is treated as breaking a rule, and you can pay by setting the rule aside once. No version reads the copy where it is: put it back as rules.json, while Orivon is closed, in a version of Orivon that reads it, to have the rules again.',
    warning: true,
    buttons: ['Cancel', 'Set aside the rules file (press twice)'],
    cancelId: 0,
    guarded: [SET_ASIDE_BUTTON],
    doublePress: [SET_ASIDE_BUTTON],
    focus: 'dialog'
  }
}

/** The button of the question that replaces what the file holds of a rule this version cannot read. */
export const REPLACE_BUTTON = 1

const TYPE_WORDS: Readonly<Record<PaymentType, string>> = { ethereum: 'Ethereum payments', 'bitcoin-onchain': 'Bitcoin on-chain', lightning: 'Lightning' }
const KIND_WORDS: Readonly<Record<RuleKind, string>> = {
  'never-custodial': 'Never use custodial routes',
  'prefer-lightning': 'Prefer Lightning',
  'max-fee': 'the fee limit',
  'only-facilitators': 'Only these facilitators',
  'always-shield-through': 'Always shield through',
  unread: 'a rule'
}

/**
 * The question before a rule is set or cleared that takes out what the file holds of a rule this version cannot read: what is replaced, and that Keep changes nothing. A rule this
 * version cannot read still counts, so it is never lifted without the person's say.
 */
export function replaceUnreadRuleQuestion (paymentType: PaymentType, kind: RuleKind, clearing: boolean, taken: RuleReplaces): QuestionSpec {
  const title = TYPE_WORDS[paymentType]
  const rules = taken.rules === 1 ? 'a rule of that kind' : `${String(taken.rules)} rules of that kind`
  const held = [...(taken.rules > 0 ? [rules] : []), ...(taken.typeKept ? [`what it holds for ${title} in a form it cannot read, which may be a rule of any kind`] : [])].join(' and ')
  const it = taken.rules + (taken.typeKept ? 1 : 0) === 1 ? 'it' : 'them'
  return {
    kind: 'confirm',
    title: 'Replace a payment rule this version cannot read?',
    message: `Your payment rules file holds ${held} that this version of Orivon cannot read; a newer version may have written ${it}. ${clearing ? 'Turning off' : 'Setting'} ${KIND_WORDS[kind]} for ${title} replaces ${it}: no version will find ${it} in the file afterwards, and routes of ${title} are no longer treated as breaking a rule this version cannot read, unless the file keeps more. Keep leaves the file as it is and changes nothing.`,
    warning: true,
    buttons: ['Keep', 'Replace (press twice)'],
    cancelId: 0,
    guarded: [REPLACE_BUTTON],
    doublePress: [REPLACE_BUTTON],
    focus: 'dialog'
  }
}

/** What the two requests that change the rules need: the settings, the way to ask the person, who asked, and whether the window is private. */
interface RulesCommand {
  readonly settings: PaymentRulesSettings | undefined
  readonly ask: ((caller: InternalCaller, spec: QuestionSpec) => Promise<QuestionResult>) | undefined
  readonly caller: InternalCaller
  readonly privateSession: boolean
}

type RulesReply = { readonly ok: true } | { readonly ok: false, readonly reason: 'private-session' | 'unavailable' | 'invalid-request' | 'not-saved' | 'declined' | 'failed' }
const UNAVAILABLE: RulesReply = { ok: false, reason: 'unavailable' }

/** `setPaymentRule`: sets or clears one rule, after asking when that replaces a rule this version cannot read. Nothing is replaced for a page that cannot press the button. */
export async function setPaymentRule (request: Readonly<Record<string, unknown>>, { settings, ask, caller, privateSession }: RulesCommand): Promise<RulesReply> {
  // Payments are not available in a private window, so a rule set there would be for nothing.
  if (privateSession) return { ok: false, reason: 'private-session' }
  if (settings === undefined) return UNAVAILABLE
  // Clearing a rule is said as `rule: null`; a request with no `rule` at all is a malformed one, not a clearing.
  if (request['rule'] === undefined) return { ok: false, reason: 'invalid-request' }
  const rule = request['rule'] === null ? undefined : request['rule']
  let changed = settings.set(request['paymentType'], request['kind'], rule)
  if (changed === 'replaces-unread') {
    if (ask === undefined) return UNAVAILABLE
    // The settings found a payment type and a kind to be real, or the change would have been invalid.
    const question = replaceUnreadRuleQuestion(request['paymentType'] as PaymentType, request['kind'] as RuleKind, rule === undefined, settings.replaces(request['paymentType'], request['kind'], rule === undefined))
    const answer = await ask(caller, question)
    if (!(answer.clicked === true && answer.response === REPLACE_BUTTON)) return { ok: false, reason: 'declined' }
    changed = settings.set(request['paymentType'], request['kind'], rule, true)
  }
  return changed === 'saved' ? { ok: true } : changed === 'invalid' ? { ok: false, reason: 'invalid-request' } : { ok: false, reason: 'not-saved' }
}

/** `setAsidePaymentRules`: the file is moved aside only after a question with two presses, which main asks and a page cannot answer. */
export async function setAsidePaymentRules ({ settings, ask, caller, privateSession }: RulesCommand): Promise<RulesReply> {
  if (privateSession) return { ok: false, reason: 'private-session' }
  if (settings === undefined || ask === undefined || !settings.unread().canSetAside) return UNAVAILABLE
  const answer = await ask(caller, setAsideRulesQuestion())
  if (!(answer.clicked === true && answer.response === SET_ASIDE_BUTTON)) return { ok: false, reason: 'declined' }
  return settings.setAside().ok ? { ok: true } : { ok: false, reason: 'failed' }
}
