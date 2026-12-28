// The forgets of the Account (specific) grants that the grants file being left as it is kept from being made, written down beside the file and made at the first
// start that reads it. The list is the one the other stores of the person's choices keep (`../integrations/choices-owed.ts`); an entry is the kind of forget, what it
// names, and the time it was written down. A payment takes only the grants given at or before that time (`AccountSpecificGrant.givenAt`), so a grant given after the
// Delete is never taken back by a forget that is made again; a start that starts over bytes that are not JSON drops the list, since what the forgets were to take out is
// gone, and a start that finds no file keeps it for a file put back. An entry with no time, or one this build did not write, stays on the list, takes nothing and is told to a report.
// The time is the system clock's: a clock set back after a Delete lets the payment take a grant given since. A grant with no time, a record this build cannot read that
// names the site, and a grant carried by an older build with its old time are taken too; all of them take a grant away and none gives one, so the person is asked again.
import { createChoicesOwed, stampOf, stamped } from '../integrations/choices-owed.js'
import type { Paid } from '../integrations/choices-owed.js'
import type { OwedWords } from '../integrations/releases-owed.js'
import type { Log } from '../integrations/stored-file.js'

export const ACCOUNT_SPECIFIC_OWED_FILE = 'account-specific-owed.json'

/** The list's name in the log and in a report, and its file. A principal and a site written whole fit in an entry. */
export const ACCOUNT_SPECIFIC_OWED_WORDS: OwedWords = { store: 'account-specific-owed', what: 'The forgets owed to the Account (specific) grants', file: ACCOUNT_SPECIFIC_OWED_FILE, maxEntry: 1024, storeFile: 'account-specific.json' }

/** What a report is told, in fixed words that name no site and no principal. */
export const ACCOUNT_SPECIFIC_OWED_NOTE = 'A Delete, Clear data, switch or removal of Account (specific) grants was written down: the file that keeps them cannot be used now, so it is made at the first start that can read the file.'
/** What the log line of that note adds: the file, and what a version that reads it sooner still finds. */
export const ACCOUNT_SPECIFIC_OWED_DETAIL = `${ACCOUNT_SPECIFIC_OWED_FILE}; a version of Orivon that reads the file before then still finds them`
export const ACCOUNT_SPECIFIC_OWED_FAILED_NOTE = 'A forget of Account (specific) grants could not be written down while the file that keeps them cannot be used, so a version of Orivon that reads the file may still find them.'
export const ACCOUNT_SPECIFIC_OWED_DROPPED_NOTE = 'Forgets of Account (specific) grants that were written down were dropped, because the file they were to take grants out of was started over; a copy of the old one is kept beside it.'
export const ACCOUNT_SPECIFIC_OWED_UNPAID_NOTE = 'Forgets of Account (specific) grants that were written down could not all be taken off the list, and are tried again at the next start; a grant given since is not taken by them.'
/** What a report says of forgets made again at a start that could not be finished (`noteUnpaid`). */
export const ACCOUNT_SPECIFIC_UNFINISHED_SENTENCE = 'A grant given since is not taken by them.'

/** What a Delete (`site`), Clear data (`every-site`), the removal of the record that held an integration (`principal`) and the switch of one grant (`grant`) take back. */
export type Forget =
  | { readonly kind: 'site', readonly origin: string }
  | { readonly kind: 'every-site' }
  | { readonly kind: 'principal', readonly principal: string }
  | { readonly kind: 'grant', readonly principal: string, readonly origin: string }

/** A forget as it is written down: with the time it was written down. */
export type Owed = Forget & { readonly at: number }

const SITE = 'site'
const EVERY_SITE = 'every-site'
const PRINCIPAL = 'principal'
const GRANT = 'grant'

/** The entry that writes `owed` down, or undefined when a part of it cannot be told apart from the next in a line of words. */
export function entryOf (owed: Owed): string | undefined {
  const words = owed.kind === EVERY_SITE ? [EVERY_SITE] : owed.kind === SITE ? [SITE, owed.origin] : owed.kind === PRINCIPAL ? [PRINCIPAL, owed.principal] : [GRANT, owed.principal, owed.origin]
  return words.every((word) => word.length > 0 && !/\s/.test(word)) ? stamped(words, owed.at) : undefined
}

/** The forget an entry writes down, or undefined for one this build did not write, which includes an entry with no time. */
export function forgetOf (entry: string): Owed | undefined {
  const written = stampOf(entry)
  if (written === undefined) return undefined
  const [kind, first, second, ...more] = written.rest.split(' ')
  const { at } = written
  if (kind === EVERY_SITE) return first === undefined ? { kind, at } : undefined
  if (first === undefined || first.length === 0 || more.length > 0) return undefined
  if (kind === SITE) return second === undefined ? { kind, origin: first, at } : undefined
  if (kind === PRINCIPAL) return second === undefined ? { kind, principal: first, at } : undefined
  return kind === GRANT && second !== undefined && second.length > 0 ? { kind, principal: first, origin: second, at } : undefined
}

/** Whether `forget` takes back the grant of `principal` at `origin`, whatever its time. */
export function takes (forget: Forget, principal: string, origin: string): boolean {
  switch (forget.kind) {
    case 'every-site': return true
    case 'site': return forget.origin === origin
    case 'principal': return forget.principal === principal
    case 'grant': return forget.principal === principal && forget.origin === origin
  }
}

export interface AccountSpecificOwedList {
  /** Writes `forget` down as of `at`; false when the list does not hold it afterwards: its file cannot be written, or the forget is too long for an entry. */
  readonly owe: (forget: Forget, at: number) => boolean
  /** Makes each forget owed with `make` (which throws when it could not be made and kept), then takes it off the list; one `make` threw for, or that this build does not know, stays and is counted as failed. Never throws. */
  readonly pay: (make: (forget: Owed) => void) => Paid
  /** Takes every forget off the list: what they were to take out is gone. `dropped` is how many came off, `left` how many could not, or undefined when the list cannot be read and holds a number that cannot be told. */
  readonly clear: () => { readonly dropped: number, readonly left: number | undefined }
}

/** The list kept beside the grants file at `file`, read when first used. */
export function createAccountSpecificOwed (file: string, log: Log): AccountSpecificOwedList {
  const list = createChoicesOwed(file, ACCOUNT_SPECIFIC_OWED_WORDS, log)
  return {
    owe: (forget, at) => {
      const entry = entryOf({ ...forget, at })
      return entry !== undefined && list.owe(entry)
    },
    pay: (make) => list.pay((entry) => {
      const forget = forgetOf(entry)
      if (forget === undefined) throw new Error('this version does not know how to make it')
      make(forget)
    }),
    clear: () => {
      const dropped = list.clear()
      return { dropped, left: list.unreadable() ? undefined : list.count() }
    }
  }
}
