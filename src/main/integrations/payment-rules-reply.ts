// What the Payments list's rules request answers, and the question asked before the rules file this version does not read is moved aside.
import type { PaymentRulesSettings } from '../payments/payment-rules-settings.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'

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
    message: 'The file that holds your payment rules is not one this version of Orivon reads. Setting it aside moves it, as it is, onto the copy that Orivon kept of it (rules.json.corrupt in the payments folder of your profile), or to a name of its own there (rules.json.unreadable- and a time) when no copy was kept, and none of the rules in it apply here. Until then every route is treated as breaking a rule, and you can pay by setting the rule aside once. No version reads the copy where it is: put it back as rules.json, while Orivon is closed, in a version of Orivon that reads it, to have the rules again.',
    warning: true,
    buttons: ['Cancel', 'Set aside the rules file (press twice)'],
    cancelId: 0,
    guarded: [SET_ASIDE_BUTTON],
    doublePress: [SET_ASIDE_BUTTON],
    focus: 'dialog'
  }
}
