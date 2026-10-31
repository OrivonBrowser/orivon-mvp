// What the page says when main refuses, in the words a person reads. A reason main did not send, or sent in a form this
// page does not know, gets the plain line at the end.
export const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'
export const PRIVATE_HOW = 'To use it here, turn on Allow in private windows for the Orivon account in a normal window, under Integrations.'
export const PRIVATE_READ_ONLY = 'Accounts are created, shown and removed in a normal window.'
export const NO_KEYRING = 'This computer has no OS keyring: this account lasts until you close Orivon.'
export const INVALID_PHRASE = 'Not a valid recovery phrase'

const REASONS: Readonly<Record<string, string>> = {
  private: PRIVATE_WORDS,
  'invalid-phrase': INVALID_PHRASE,
  'invalid-label': 'That name cannot be used. Use one line of 1 to 100 characters.',
  'too-many': 'This browser already holds as many accounts as it can.',
  'not-saved': 'The account could not be saved, so nothing was changed.',
  'unreadable-file': 'The file that holds your accounts could not be read, so nothing was changed.',
  locked: 'Your keyring would not open this account. Unlock it and try again.',
  busy: 'Answer the question that is open first.',
  'no-reveal': 'Show the recovery phrase first.',
  'unknown-account': 'That account is no longer here.',
  'unknown-create': 'That new account was not kept. Start again.',
  'no-phrase': 'This account holds no recovery phrase.',
  cancelled: ''
}

/** The line for a refusal reply, or null when the reply is not one. An empty line means nothing is to be said. */
export function refusalWords (reply: unknown): string | null {
  if (typeof reply !== 'object' || reply === null || (reply as { ok?: unknown }).ok !== false) return null
  const reason = (reply as { reason?: unknown }).reason
  return typeof reason === 'string' && Object.hasOwn(REASONS, reason) ? REASONS[reason] as string : 'Something went wrong. Nothing was changed.'
}

export const createdOn = (at: number): string => at > 0 ? new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
