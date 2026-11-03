// The question a site's own integration puts to the person the first time it wants an Account: "Account (specific)". One row, at the risk the one
// table gives it (`../../standards/risk-table.ts`'s `BROAD_RISK`), which decision 19 may show softened exactly as it softens any high row: amber with one
// press when the site's first-priority provider rates it Level 4 and none warns, red with two presses otherwise. The fact that makes it risky is
// written on the row in both cases. The accounts to pick from are radios; every signature is still confirmed per call, apart from this question.
// Only a pressed button answers: Escape, a closed tab and an abort leave the question unanswered, and nothing is recorded for them.
import { fail } from '../../broker/errors.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import { BROAD_RISK } from '../../standards/risk-table.js'
import { warningFacts } from '../../trust/warning-words.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { ALLOW_ON_THIS_SITE, NOT_NOW, ONLY_THIS_TIME } from './code-grant-words.js'
import { softenedLine } from './grant-level.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import { riskLevelOf, shownRisk } from './risk-scale.js'
import type { SofteningAnswer, SofteningLookup } from './score-softening.js'

/** The tag the row wears: the name of the grant in the table of what a site may be given. */
export const ACCOUNT_SPECIFIC_TAG = 'Account (specific)'
export const ACCOUNT_SPECIFIC_LEARNS = 'it can derive every address of the account you pick, so it can see all your balances and activity.'
export const ACCOUNT_SPECIFIC_NOTE = 'Every signature it asks for still comes to you first.'
const ACCOUNTS_HEADING = 'Use this account'

const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

/** One account the person may pick, as the question draws it: the browser's words for it and for where its keys are kept, never the account's own. */
export interface AccountOption {
  /** A word of this question, never the account's own id. */
  readonly id: string
  readonly label: string
  readonly where: string
}

export interface AccountSpecificAsk {
  /** The site the integration runs for, as a canonical origin. */
  readonly origin: string
  /** The coin the integration answers, as the site wrote its code. */
  readonly code: string
  /** At least one; the first is the default. */
  readonly accounts: readonly AccountOption[]
  readonly caller: CodeGrantCaller
  readonly signal: AbortSignal
}

export type AccountSpecificAnswer =
  | { readonly decision: 'not-now' }
  | { readonly decision: 'this-time' | 'remembered', readonly account: string }

export type AccountSpecificPrompt = (ask: AccountSpecificAsk) => Promise<AccountSpecificAnswer>

export interface AccountSpecificPromptDeps {
  /** The asker's score and whether it softens its high rows (`./score-softening.ts`), waited for at most the lookup's own limit. */
  readonly softeningFor?: SofteningLookup
}

/** The question for one ask: pure, so the words and the buttons read the same wherever it is drawn. */
export function accountSpecificQuestion (display: string, ask: Pick<AccountSpecificAsk, 'code' | 'accounts'>, softening: SofteningAnswer): QuestionSpec {
  const base = riskLevelOf(BROAD_RISK)
  const risk = shownRisk(base, { enabled: true, firstPriorityLevel4: softening.level === 4, anyWarning: (softening.warnings ?? []).length > 0 })
  const facts = [...warningFacts(softening.warnings ?? []), ...(risk !== base ? [softenedLine(display, softening.badge)] : [])]
  return {
    kind: 'consent',
    origin: display,
    title: `${display} wants to use your account for its own coin`,
    message: ACCOUNT_SPECIFIC_NOTE,
    choices: [{ id: 'r0', icon: 'code-network', message: `Use your account to sign for ${ask.code}`, detail: `What it learns: ${ACCOUNT_SPECIFIC_LEARNS}`, risk, tag: ACCOUNT_SPECIFIC_TAG, on: true }],
    ...(facts.length === 0 ? {} : { facts }),
    ...(softening.badge === undefined ? {} : { badge: softening.badge }),
    optionsLabel: ACCOUNTS_HEADING,
    options: ask.accounts.map((account, index) => ({ id: account.id, message: index === 0 ? `${account.label} (default)` : account.label, detail: account.where, selected: index === 0 })),
    buttons: ['Not now', 'Only this time', 'Allow on this site'],
    cancelId: NOT_NOW,
    guarded: [ONLY_THIS_TIME, ALLOW_ON_THIS_SITE],
    // A high or severe row makes both granting buttons a second press; softened to medium they are single.
    doublePressWhenRisky: [ONLY_THIS_TIME, ALLOW_ON_THIS_SITE],
    focus: 'dialog'
  }
}

export function createAccountSpecificPrompt ({ softeningFor = NO_SOFTENING }: AccountSpecificPromptDeps = {}): AccountSpecificPrompt {
  return async (ask) => {
    const softening = await softeningFor(ask.origin, true)
    // The page may have left, or stopped waiting, while the score was read: never show a question for a page the person no longer sees.
    if (ask.signal.aborted || !ask.caller.stillOn(ask.origin)) throw fail('closed', 'the page that asked has left')
    const release = holdCaller(ask.caller)
    try {
      const result = await askCaller(ask.caller, accountSpecificQuestion(formatOriginForDisplay(ask.origin), ask, softening), ask.signal)
      if (result.clicked !== true) throw fail('closed', 'the question was closed without an answer')
      if (result.response === NOT_NOW) return { decision: 'not-now' }
      if (result.response !== ONLY_THIS_TIME && result.response !== ALLOW_ON_THIS_SITE) throw fail('closed', 'the question was closed without an answer')
      // The one row switched off is a Not now: the person gave it nothing.
      if (!(result.chosen ?? []).includes('r0')) return { decision: 'not-now' }
      const picked = ask.accounts.find((account) => account.id === result.option) ?? ask.accounts[0]
      if (picked === undefined) throw fail('unavailable', 'no account to pick')
      return { decision: result.response === ONLY_THIS_TIME ? 'this-time' : 'remembered', account: picked.id }
    } finally {
      release()
    }
  }
}
