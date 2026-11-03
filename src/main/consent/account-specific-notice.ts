// The notice a site's own integration gets in place of the question when the window has no account to ask about: a private window where no account
// is allowed, or a normal window with none made. Never silence, since a call that waits for nothing would tell the site there is no wallet before
// the person was told; it is closed by the person alone, and the call it was shown for fails as a "Not now" does.
import { fail } from '../../broker/errors.js'
import type { CodeGrantCaller } from '../../broker/use-contracts.js'
import type { QuestionSpec } from '../shell/question/question-spec.js'
import { askCaller, holdCaller } from './ask-caller.js'
import { formatOriginForDisplay } from './grant-prompt-origin.js'

export interface AccountSpecificNoticeAsk {
  /** The site the integration runs for, as a canonical origin. */
  readonly origin: string
  readonly privateSession: boolean
  readonly caller: CodeGrantCaller
  readonly signal: AbortSignal
}

export const NO_ACCOUNT_PRIVATE = 'No account is allowed in a private window. In a normal window, turn on "Allow in private windows" for an account in the wallet, then open a private window again.'
export const NO_ACCOUNT_NORMAL = 'You have no account to use yet. Make one in the wallet, then try again.'

export function accountSpecificNoticeQuestion (display: string, privateSession: boolean): QuestionSpec {
  return {
    kind: 'notice',
    origin: display,
    title: `${display} wants to use your account for its own coin`,
    message: privateSession ? NO_ACCOUNT_PRIVATE : NO_ACCOUNT_NORMAL,
    buttons: ['OK'],
    cancelId: 0,
    focus: 'dialog'
  }
}

/** Shows the notice in the asking tab and resolves once the person closed it. Rejects `closed` when the page that asked has left. */
export async function showAccountSpecificNotice (ask: AccountSpecificNoticeAsk): Promise<void> {
  if (ask.signal.aborted || !ask.caller.stillOn(ask.origin)) throw fail('closed', 'the page that asked has left')
  const release = holdCaller(ask.caller)
  try {
    await askCaller(ask.caller, accountSpecificNoticeQuestion(formatOriginForDisplay(ask.origin), ask.privateSession), ask.signal)
  } finally {
    release()
  }
  if (ask.signal.aborted) throw fail('closed', 'the page that asked has left')
}
