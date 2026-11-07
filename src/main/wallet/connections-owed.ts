// The forgets of the wallet connections that the connections file being left as it is kept from being made, written down beside the file and made at the
// first start that reads it. The list is the one the other stores of the person's choices keep (`../integrations/choices-owed.ts`); what is written in it is a
// forget in the words of `Forget` and the time it was written down, and nothing else. A forget that is made more than once (a payment whose write did not land,
// an entry that could not be taken off the list) takes only the records made at or before that time, so a connection or a switch-off made after the Delete is
// never taken back; a set-aside of the file and a Clear data of every site drop the list (`connections.ts`), since what the forgets were to take out is gone, and a start that finds no file keeps it for a file put back. An entry with no time is
// none this build wrote: it stays on the list, takes nothing and is told to a report. The time is the system clock's: a record connected while the clock was
// ahead has a `connectedAt` later than the time of a Delete made after it, and survives the first payment.
import { createChoicesOwed, stampOf, stamped } from '../integrations/choices-owed.js'
import type { Paid } from '../integrations/choices-owed.js'
import type { Log } from '../integrations/stored-file.js'

export const CONNECTIONS_OWED_FILE = 'connections-owed.json'

/**
 * What a Delete or Clear data forgets: a site and the integrations it brought except the ones that stay, some principals, or every site. `at` is the time it was written
 * down: only the records made at or before it go. Left out, every record goes.
 */
export type Forget =
  | { readonly kind: 'site', readonly origin: string, readonly keeping: readonly string[], readonly at?: number }
  | { readonly kind: 'principals', readonly principals: readonly string[], readonly at?: number }
  | { readonly kind: 'every-site', readonly at?: number }

/** The longest an entry can be: a site with sixteen integrations of ids forty characters long, and room beside them. */
const MAX_ENTRY = 1024

export interface ConnectionsOwedList {
  /** Writes `forget` down as of `at`; false when the list does not hold it afterwards: the file of the list cannot be written, or the forget is too long for an entry of it. */
  readonly owe: (forget: Forget, at: number) => boolean
  /** Makes each forget owed with `make` (which throws when it could not be made and kept), then takes it off the list; one `make` threw for, or that this build does not know, stays and is counted as failed. Never throws. */
  readonly pay: (make: (forget: Owed) => void) => Paid
  /** Takes every forget off the list: what they were to take out is gone. `dropped` is how many came off, `left` how many could not, or undefined when the list cannot be read and holds a number of them that cannot be told. */
  readonly clear: () => { readonly dropped: number, readonly left: number | undefined }
  /** Whether the list could not be read: a forget may be owed that `pay` did not see, and a record made before it is then live, however old it is. */
  readonly unreadable: () => boolean
}

const SITE = 'site'
const PRINCIPALS = 'principals'
const EVERY_SITE = 'every-site'
/** In a `principals` entry, the word for "no origin: the principals are written whole". */
const NO_ORIGIN = '-'
const INTEGRATION = 'integration:'

/** The principals of an origin's own integrations are written without their prefix, which the entry's origin already says. */
const prefixOf = (origin: string): string => `${INTEGRATION}${origin}#`

const shortened = (origin: string, principal: string): string => principal.startsWith(prefixOf(origin)) ? principal.slice(prefixOf(origin).length - 1) : principal

const restored = (origin: string, written: string): string => written.startsWith('#') ? `${prefixOf(origin)}${written.slice(1)}` : written

const sorted = (principals: readonly string[]): string[] => [...new Set(principals)].sort()

/** The origin an integration's principal stands under, or undefined for any other principal. */
function integrationOrigin (principal: string): string | undefined {
  const hash = principal.indexOf('#')
  return principal.startsWith(INTEGRATION) && hash > INTEGRATION.length ? principal.slice(INTEGRATION.length, hash) : undefined
}

/** A forget as it is written down: with the time it was written down. */
export type Owed = Forget & { readonly at: number }

/** The entry that writes `owed` down, or undefined when it names nothing, or a part of it cannot be told apart from the next in a line of words. */
export function entryOf (owed: Owed): string | undefined {
  let words: string[]
  if (owed.kind === 'every-site') {
    words = [EVERY_SITE]
  } else if (owed.kind === 'site') {
    words = [SITE, owed.origin, ...sorted(owed.keeping).map((principal) => shortened(owed.origin, principal))]
  } else {
    const principals = sorted(owed.principals)
    const origin = principals.map(integrationOrigin).find((each) => each !== undefined)
    if (principals.length === 0) return undefined
    words = [PRINCIPALS, origin ?? NO_ORIGIN, ...principals.map((principal) => origin === undefined ? principal : shortened(origin, principal))]
  }
  return words.every((word) => word.length > 0 && !/\s/.test(word)) ? stamped(words, owed.at) : undefined
}

/** The forget an entry writes down, or undefined for one this build did not write, which includes an entry with no time. */
export function forgetOf (entry: string): Owed | undefined {
  const written = stampOf(entry)
  if (written === undefined) return undefined
  const [kind, ...words] = written.rest.split(' ')
  if (words.some((word) => word.length === 0)) return undefined
  const { at } = written
  if (kind === EVERY_SITE) return words.length === 0 ? { kind: 'every-site', at } : undefined
  const [first, ...others] = words
  if (first === undefined) return undefined
  if (kind === SITE) return { kind: 'site', origin: first, keeping: others.map((word) => restored(first, word)), at }
  // The first word of a `principals` entry is the origin of the short principals after it, or none.
  if (kind !== PRINCIPALS || others.length === 0) return undefined
  return { kind: 'principals', principals: others.map((word) => first === NO_ORIGIN ? word : restored(first, word)), at }
}

/** The list kept beside the connections file at `file`, read when first used. */
export function createConnectionsOwed (file: string, log: Log): ConnectionsOwedList {
  const list = createChoicesOwed(file, { store: 'connections-owed', what: 'The forgets owed to the wallet connections', file: CONNECTIONS_OWED_FILE, maxEntry: MAX_ENTRY, storeFile: 'connections.json' }, log)
  return {
    owe: (forget, at) => {
      if (forget.kind === 'principals' && forget.principals.length === 0) return true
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
    },
    unreadable: list.unreadable
  }
}
