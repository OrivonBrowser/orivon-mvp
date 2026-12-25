// What the Account does the first time its host runs: with no account kept, it makes one, as the built-in Account does at a profile's first start, and with nothing to seal a phrase under it says so and
// makes none. A test build may hand it a phrase to keep for the run instead (`testPhrase`), which is kept in memory and written nowhere.
import { MAIN_ACCOUNT_LABEL } from './book.js'
import type { Book } from './book.js'
import type { Provider } from './provider.js'

/** What the first run decided: `needs-setup` is no OS keyring to seal under (or no grant to use it), so nothing is made and the person is told. */
export type FirstRun = 'test-account' | 'existing' | 'created' | 'needs-setup'

export interface FirstRunDeps {
  readonly book: Pick<Book, 'accounts' | 'create' | 'sealsNow'>
  readonly provider: Pick<Provider, 'keepInMemory'>
  readonly testPhrase?: string | undefined
}

export async function runFirst (deps: FirstRunDeps): Promise<FirstRun | 'failed'> {
  if (deps.testPhrase !== undefined && deps.provider.keepInMemory(deps.testPhrase, MAIN_ACCOUNT_LABEL) !== null) return 'test-account'
  if ((await deps.book.accounts()).length > 0) return 'existing'
  if (!await deps.book.sealsNow()) return 'needs-setup'
  const made = await deps.book.create(MAIN_ACCOUNT_LABEL)
  return made.ok ? 'created' : made.reason === 'no-keyring' ? 'needs-setup' : 'failed'
}

/** The longest the Account's first list waits for its first run: under the browser's own deadline for a list (ten seconds), so a first run that never ends costs the list its answer and no strike. */
export const FIRST_RUN_WAIT_MS = 5_000

/**
 * A list of the Account's accounts that answers once the first run has ended, or after `waitMs`. The browser reads the list as soon as it starts the host, which is before the first run has
 * made the first account, and keeps what it read until the list changes under a later read: a list answered too early leaves the person with no account to the next start.
 */
export function answerAfterFirstRun<Args extends readonly unknown[], Result> (list: (...args: Args) => Promise<Result>, firstRun: Promise<unknown>, waitMs: number = FIRST_RUN_WAIT_MS): (...args: Args) => Promise<Result> {
  const ended = firstRun.then(() => undefined, () => undefined)
  return async (...args) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<void>((resolve) => { timer = setTimeout(resolve, waitMs) })
    await Promise.race([ended, late]).finally(() => { clearTimeout(timer) })
    return await list(...args)
  }
}

/** The words the health card shows while the Account cannot keep a phrase: one line, at most 80 characters. */
export const NEEDS_SETUP_WORDS = 'Needs setup: no OS keyring'
/** The words while its storage did not answer or did not keep the account. */
export const STORAGE_FAILED_WORDS = 'The accounts could not be read or saved: storage failed'
export const NEEDS_SETUP_ID = 'no-keyring'

/**
 * How many reports close together make the browser read a matter as failing (its rule for every integration, three inside ten minutes). A condition the Account knows stands is reported that many
 * times at once, so the person reads it on the health card at the first run and not only after the third visit.
 */
const REPORTS_TO_STAND = 3

/** Says how the first run came out to the browser: the Account needs setup, its storage failed, or (with no words) it is well. A run that failed to finish is a storage failure. */
export function reportFirstRun (outcome: FirstRun | 'failed', condition: (id: string, words?: string) => void): void {
  if (outcome !== 'needs-setup' && outcome !== 'failed') {
    condition(NEEDS_SETUP_ID)
    return
  }
  for (let report = 0; report < REPORTS_TO_STAND; report += 1) condition(NEEDS_SETUP_ID, outcome === 'failed' ? STORAGE_FAILED_WORDS : NEEDS_SETUP_WORDS)
}
