// The forgets of the wallet connections that the connections file being left as it is kept from being made, written down beside the file and made at the
// first start that reads it. The list is the one the other stores of the person's choices keep (`../integrations/choices-owed.ts`); what is written in it is a
// forget in the words of `Forget` and the time it was written down, and nothing else. A forget that is made more than once (a payment whose write did not land,
// an entry that could not be taken off the list) takes only the records made at or before that time, so a connection or a switch-off made after the Delete is
// never taken back; a start that read no file drops the list (`connections.ts`), since what the forgets were to take out is not there.
import { ALL_SITES, createChoicesOwed } from '../integrations/choices-owed.js'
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

export interface ConnectionsOwedList {
  /** Writes `forget` down as of `at`; false when the list does not hold it afterwards: the file of the list cannot be written, or the forget is too long for an entry of it. */
  readonly owe: (forget: Forget, at: number) => boolean
  /** Makes each forget owed with `make` (which throws when it could not be made and kept), then takes it off the list; one `make` threw for, or that this build does not know, stays. Never throws. */
  readonly pay: (make: (forget: Forget) => void) => Paid
  /** Takes every forget off the list: what they were to take out is gone. `dropped` is how many came off, `left` how many could not. */
  readonly clear: () => { readonly dropped: number, readonly left: number }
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

const STAMP = /^@(\d{1,15})$/

/** A forget as it is written down: with the time it was written down. */
export type Owed = Forget & { readonly at: number }

/** The entry that writes `owed` down, or undefined when it names nothing, or a part of it cannot be told apart from the next in a line of words. */
export function entryOf (owed: Owed): string | undefined {
  const stamp = `@${String(owed.at)}`
  let words: string[]
  if (owed.kind === 'every-site') {
    words = [EVERY_SITE, stamp]
  } else if (owed.kind === 'site') {
    words = [SITE, stamp, owed.origin, ...sorted(owed.keeping).map((principal) => shortened(owed.origin, principal))]
  } else {
    const principals = sorted(owed.principals)
    const origin = principals.map(integrationOrigin).find((each) => each !== undefined)
    if (principals.length === 0) return undefined
    words = [PRINCIPALS, stamp, origin ?? NO_ORIGIN, ...principals.map((principal) => origin === undefined ? principal : shortened(origin, principal))]
  }
  return words.every((word) => word.length > 0 && !/\s/.test(word)) ? words.join(' ') : undefined
}

/** The forget an entry writes down, or undefined for one this build did not write. An entry that carries no time (the first form of the list) is a forget with none: it takes every record. */
export function forgetOf (entry: string): Forget | undefined {
  if (entry === ALL_SITES) return { kind: 'every-site' }
  const [kind, ...words] = entry.split(' ')
  if (words.some((word) => word.length === 0)) return undefined
  const match = STAMP.exec(words[0] ?? '')
  const timed = match === null ? {} : { at: Number(match[1]) }
  const rest = match === null ? words : words.slice(1)
  if (kind === EVERY_SITE) return match !== null && rest.length === 0 ? { kind: 'every-site', ...timed } : undefined
  const [first, ...others] = rest
  if (first === undefined) return undefined
  if (kind === SITE) return { kind: 'site', origin: first, keeping: others.map((word) => restored(first, word)), ...timed }
  if (kind !== PRINCIPALS) return undefined
  // With a time, the first word is the origin of the short principals, or none; the first form had the principals whole.
  const origin = match === null ? NO_ORIGIN : first
  const principals = match === null ? rest : others
  return principals.length === 0 ? undefined : { kind: 'principals', principals: principals.map((word) => origin === NO_ORIGIN ? word : restored(origin, word)), ...timed }
}

/** The list kept beside the connections file at `file`, read when first used. */
export function createConnectionsOwed (file: string, log: Log): ConnectionsOwedList {
  const list = createChoicesOwed(file, { store: 'connections-owed', what: 'The forgets owed to the wallet connections', file: CONNECTIONS_OWED_FILE }, log)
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
      return { dropped, left: list.count() }
    }
  }
}
