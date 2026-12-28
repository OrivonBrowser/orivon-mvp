// What the page says when main refuses, in the words a person reads. A reason main did not send, or sent in a form this
// page does not know, gets the plain line at the end.
export const PRIVATE_WORDS = 'The Orivon wallet is not available in a private window.'
export const NO_ACCOUNTS = 'No account can pay yet. Set one up in Integrations, under Accounts.'
/** The line under the title of the Accounts view: where the recovery-phrase Accounts are managed. */
export const ACCOUNTS_ELSEWHERE = 'Accounts that keep a recovery phrase are set up, backed up and removed in their own page: open Integrations, Accounts, and press Set up or Open on the Account.'
/** The panel at the top of the accounts when the file of the keys saved for installed Accounts is left as it is. */
export const blockedKeysWords = (blocked: { readonly cause: 'form' | 'read', readonly copy?: string }, isPrivate: boolean): string => {
  if (isPrivate) return 'This private window was not given a copy of the keys saved for installed Accounts that it can use, so no Account key is trusted in it. Use the Account in a normal window.'
  if (blocked.cause === 'read') return 'The file of keys saved for installed Accounts could not be read, so it was left as it is and no Account key is trusted until it can be. Restart Orivon. If this stays, check that wallet/account-keys.json in your profile folder can be opened.'
  return `The file of keys saved for installed Accounts is not one this version of Orivon can read. It was left as it is, and ${blocked.copy === undefined ? 'no copy of it could be made' : `a copy was kept in the wallet folder of your profile as ${blocked.copy}`}. No Account is held to a key until this is settled, so none can sign. A newer version of Orivon may read it, or you can set it aside and start again: every Account is then held to the first key it answers.`
}
export const SET_KEYS_ASIDE_LABEL = 'Set the saved Account keys aside and start again'
/** Where the files of saved Account keys that were set aside are kept. */
export const keyAsideWords = (names: readonly string[]): string => names.length === 1
  ? `A file of saved Account keys that this version of Orivon could not read is kept in the wallet folder of your profile as ${names[0] ?? ''}. A version that can read it can use it again.`
  : `${String(names.length)} files of saved Account keys that this version of Orivon could not read are kept in the wallet folder of your profile as ${names.join(', ')}. A version that can read them can use them again.`
/** The line under the accounts when keys of Accounts that are no longer installed are kept for now. */
export const sparedKeysWords = (count: number): string => `${count === 1 ? 'The saved keys of one Account that is no longer installed are' : `The saved keys of ${String(count)} Accounts that are no longer installed are`} kept for now, because a file of the installed integrations holds something this version of Orivon cannot read, or a copy of such a file was set aside, so it cannot tell whether they are installed. Nothing uses them. They go at the next change of the installed integrations once nothing is in doubt, or when you add the Account again and then remove it.`
export const SITES_PRIVATE = 'Addresses, connections and activity are kept in a normal window. Open the wallet there to see them.'

const REASONS: Readonly<Record<string, string>> = {
  private: PRIVATE_WORDS,
  'nothing-to-set-aside': 'There is nothing to set aside.',
  'not-moved': 'The file could not be moved, so nothing was changed.',
  busy: 'Answer the question that is open first.',
  'unknown-account': 'That account is no longer here.',
  unavailable: 'The wallet is not ready yet. Try again in a moment.',
  'list-unreadable': 'A file of your integrations cannot be used, so nothing was changed. Integrations, Health says which file and how to go on.',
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
  'nothing-kept': 'There is nothing left to set aside.',
  'copy-failed': 'The file could not be copied, so nothing was set aside. The file is as it was.',
  'invalid-label': 'That name cannot be used. Use one line of 1 to 60 characters.'
}

/** What the page says once items are set aside: how many, and where the copy of the whole file is. */
export function setAsideWords (items: number, copy: string, wholeFile: boolean): string {
  const what = wholeFile ? 'The connections file was set aside and a new one started' : `Set aside ${String(items)} ${items === 1 ? 'item' : 'items'}`
  return `${what}. A copy of the whole file is kept as ${copy} in the wallet folder of your profile.`
}

/** The line for a refusal reply, or null when the reply is not one. An empty line means nothing is to be said. */
export function refusalWords (reply: unknown, own: Readonly<Record<string, string>> = {}): string | null {
  if (typeof reply !== 'object' || reply === null || (reply as { ok?: unknown }).ok !== false) return null
  const reason = (reply as { reason?: unknown }).reason
  if (typeof reason === 'string' && Object.hasOwn(own, reason)) return own[reason] as string
  return typeof reason === 'string' && Object.hasOwn(REASONS, reason) ? REASONS[reason] as string : 'Something went wrong. Nothing was changed.'
}

export const createdOn = (at: number): string => at > 0 ? new Date(at).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : ''
