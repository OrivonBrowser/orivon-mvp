// What the Account's panel says, as plain functions so a test reads the words without a page: the line under each account, the notice when nothing can seal a phrase, and what each action came to.
import type { MakeOutcome } from './book.js'
import type { StoredAccount } from './store.js'

export const NO_KEYRING_WORDS = 'No OS keyring is available here, so a recovery phrase cannot be kept on this computer. A phrase you import is held in memory while this wallet is running and is gone when it stops.'
export const SIGNING_WORDS = 'Your keys are kept by this wallet. It signs only what you confirm in the sheet.'
export const BACKUP_WORDS = 'Write these words down in order and keep them somewhere only you can reach. Anyone who has them holds your keys, and removing this wallet from the browser deletes the phrases it keeps.'
export const NOT_OPENED_WORDS = 'The phrase could not be opened now. Nothing was changed.'
export const MARK_NOT_SAVED_WORDS = 'That could not be saved. Nothing was changed.'
export const MEMORY_IMPORTED_WORDS = 'Imported for this run only: it is gone when the wallet stops running.'
export const MEMORY_REFUSED_WORDS = 'The wallet did not take the phrase. Check that it is a valid recovery phrase and try again.'

export const accountLine = (account: Pick<StoredAccount, 'backedUp' | 'createdAt'>): string => account.backedUp ? 'Backed up' : 'Not backed up yet'

/** What a make or import came to, in words for the person. */
export function madeWords (outcome: MakeOutcome, verb: 'created' | 'imported'): string {
  if (outcome.ok) return verb === 'created' ? 'Account created. Back up its recovery phrase now.' : 'Account imported.'
  switch (outcome.reason) {
    case 'no-keyring': return NO_KEYRING_WORDS
    case 'not-a-phrase': return 'That is not a valid recovery phrase: check each word and the number of words.'
    case 'full': return 'This wallet keeps as many accounts as it can.'
    case 'not-saved': return 'The account could not be saved. Nothing was changed.'
  }
}
