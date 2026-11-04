// The words of the question "Account (specific)", apart from the code that draws and answers it so a visual check can compose the same question
// without the shell: one row at the risk the one table gives it (`../../standards/risk-table.ts`'s `BROAD_RISK`), which the score softening (`./score-softening.ts`) may show softened
// exactly as it softens any high row: amber with one press when the site's first-priority provider rates it Level 4 and none warns, red with two
// presses otherwise. The fact that makes it risky is written on the row in both cases.
import { BROAD_RISK } from '../../standards/risk-table.js'
import { warningFacts } from '../../trust/warning-words.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { ALLOW_ON_THIS_SITE, NOT_NOW, ONLY_THIS_TIME } from './code-grant-words.js'
import { softenedLine } from './grant-level.js'
import { riskLevelOf, shownRisk } from './risk-scale.js'
import type { SofteningAnswer } from './score-softening.js'

/** The tag the row wears: the name of the grant in the table of what a site may be given. */
export const ACCOUNT_SPECIFIC_TAG = 'Account (specific)'
export const ACCOUNT_SPECIFIC_LEARNS = 'it can derive every address of the account you pick, so it can see all your balances and activity.'
export const ACCOUNT_SPECIFIC_NOTE = 'Every signature it asks for still comes to you first.'
const ACCOUNTS_HEADING = 'Use this account'

/** One account the person may pick, as the question draws it: the browser's words for it and for where its keys are kept, never the account's own. */
export interface AccountOption {
  /** A word of this question, never the account's own id. */
  readonly id: string
  readonly label: string
  readonly where: string
}

/** The question for one ask: pure, so the words and the buttons read the same wherever it is drawn. */
export function accountSpecificQuestion (display: string, ask: { readonly code: string, readonly accounts: readonly AccountOption[] }, softening: SofteningAnswer): QuestionSpec {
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
