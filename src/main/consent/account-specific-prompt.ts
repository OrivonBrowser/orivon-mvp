// The prompt of the question a site's own integration puts to the person the first time it wants an Account (the words are in
// `./account-specific-words.ts`). The accounts to pick from are radios; every signature is still confirmed per call, apart from this question.
// Only a pressed button answers: Escape, a closed tab and an abort leave the question unanswered, and nothing is recorded for them.
import { fail } from '../../broker/errors.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import { accountSpecificQuestion } from './account-specific-words.js'
import type { AccountOption } from './account-specific-words.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { ALLOW_ON_THIS_SITE, NOT_NOW, ONLY_THIS_TIME } from './code-grant-words.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'
import type { SofteningLookup } from './score-softening.js'

const NO_SOFTENING: SofteningLookup = async () => ({ level: undefined, badge: undefined })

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
