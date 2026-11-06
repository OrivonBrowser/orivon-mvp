// What the page says when main refuses, in the words a person reads. A reason main did not send, or sent in a form this
// page does not know, gets the plain line at the end.
export const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'
export const PRIVATE_HOW = 'To use it here, turn on Allow in private windows for the Orivon account in a normal window, under Integrations.'
export const PRIVATE_READ_ONLY = 'Accounts are created, shown and removed in a normal window.'
export const NO_KEYRING = 'This computer has no OS keyring: this account lasts until you close Orivon.'
export const INVALID_PHRASE = 'Not a valid recovery phrase'
/** The line under the accounts when the file keeps saved accounts this version does not use, and what that means for them. */
export const unreadableAccountsWords = (count: number): string => count === 1
  ? 'One saved account is in a form this version of Orivon cannot use. It stays in the file as it is and is not listed here; a newer version may use it.'
  : `${String(count)} saved accounts are in a form this version of Orivon cannot use. They stay in the file as they are and are not listed here; a newer version may use them.`
export const SITES_PRIVATE = 'Addresses, connections and activity are kept in a normal window. Open the wallet there to see them.'

const REASONS: Readonly<Record<string, string>> = {
  private: PRIVATE_WORDS,
  'invalid-phrase': INVALID_PHRASE,
  'invalid-label': 'That name cannot be used. Use one line of 1 to 100 characters.',
  'too-many': 'This browser already holds as many accounts as it can.',
  'too-many-kept': 'This browser holds as many accounts as it can once the saved accounts it keeps but does not list here are counted. Remove an account you no longer need to make room.',
  'too-large': 'The file that holds your accounts is as large as this version of Orivon reads, so nothing was changed. Remove an account you do not need to make room. A record this version keeps but cannot use can only be removed with the version of Orivon that wrote it.',
  'not-saved': 'The account could not be saved, so nothing was changed.',
  'unreadable-file': 'The file that holds your accounts could not be read, so nothing was changed.',
  locked: 'Your keyring would not open this account. Unlock it and try again.',
  busy: 'Answer the question that is open first.',
  'no-reveal': 'Show the recovery phrase first.',
  'unknown-account': 'That account is no longer here.',
  'unknown-create': 'That new account was not kept. Start again.',
  'no-phrase': 'This account holds no recovery phrase.',
  unavailable: 'The wallet is not ready yet. Try again in a moment.',
  'invalid-request': 'Something went wrong. Nothing was changed.',
  'not-connected': 'That site is no longer connected.',
  'unknown-list': 'That path is not one this account can use.',
  'unknown-group': 'That group is no longer here.',
  cancelled: ''
}

/** What a view of the sites' addresses says where its own words differ from the accounts'. */
export const SITE_REASONS: Readonly<Record<string, string>> = {
  'not-saved': 'Your change could not be saved, so nothing was changed.',
  'not-ended': 'That site could not be fully disconnected. Try again.',
  'invalid-label': 'That name cannot be used. Use one line of 1 to 60 characters.'
}

/** The line for a refusal reply, or null when the reply is not one. An empty line means nothing is to be said. */
export function refusalWords (reply: unknown, own: Readonly<Record<string, string>> = {}): string | null {
  if (typeof reply !== 'object' || reply === null || (reply as { ok?: unknown }).ok !== false) return null
  const reason = (reply as { reason?: unknown }).reason
  if (typeof reason === 'string' && Object.hasOwn(own, reason)) return own[reason] as string
  return typeof reason === 'string' && Object.hasOwn(REASONS, reason) ? REASONS[reason] as string : 'Something went wrong. Nothing was changed.'
}

export const createdOn = (at: number): string => at > 0 ? new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
