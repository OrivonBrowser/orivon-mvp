// The forgets of the wallet connections that the connections file being left as it is kept from being made, written down beside the file and made at the
// first start that reads it. The list is the one the other stores of the person's choices keep (`../integrations/choices-owed.ts`); what is written in it is a
// forget in the words of `Forget`, and nothing else: a forget that is kept past a start that read no file would take out a connection made after it, so the
// store drops the list at such a start (`connections.ts`).
import { ALL_SITES, createChoicesOwed } from '../integrations/choices-owed.js'
import type { Log } from '../integrations/stored-file.js'

export const CONNECTIONS_OWED_FILE = 'connections-owed.json'

/** What a Delete or Clear data forgets: a site and the integrations it brought except the ones that stay, some principals, or every site. */
export type Forget =
  | { readonly kind: 'site', readonly origin: string, readonly keeping: readonly string[] }
  | { readonly kind: 'principals', readonly principals: readonly string[] }
  | { readonly kind: 'every-site' }

export interface ConnectionsOwed {
  /** Writes the forget down; false when the list does not hold it afterwards: the file of the list cannot be written, or the forget is too long for an entry of it. */
  readonly owe: (forget: Forget) => boolean
  /** Makes each forget owed with `make` (which throws when it could not be made and kept), then takes it off the list; one `make` threw for, or that this build does not know, stays. Never throws. */
  readonly pay: (make: (forget: Forget) => void) => void
  /** Takes every forget off the list: what they were to take out is gone. Returns how many there were. */
  readonly clear: () => number
}

const SITE = 'site'
const PRINCIPALS = 'principals'

/** The principals of an origin's own integrations are written without their prefix, which the entry's origin already says. */
const prefixOf = (origin: string): string => `integration:${origin}#`

const shortened = (origin: string, principal: string): string => principal.startsWith(prefixOf(origin)) ? principal.slice(prefixOf(origin).length - 1) : principal

const restored = (origin: string, written: string): string => written.startsWith('#') ? `${prefixOf(origin)}${written.slice(1)}` : written

const sorted = (principals: readonly string[]): string[] => [...new Set(principals)].sort()

/** The entry that writes `forget` down, or undefined when it names nothing, or a part of it cannot be told apart from the next in a line of words. */
export function entryOf (forget: Forget): string | undefined {
  if (forget.kind === 'every-site') return ALL_SITES
  const words = forget.kind === 'site'
    ? [SITE, forget.origin, ...sorted(forget.keeping).map((principal) => shortened(forget.origin, principal))]
    : [PRINCIPALS, ...sorted(forget.principals)]
  return words.length > 1 && words.every((word) => word.length > 0 && !/\s/.test(word)) ? words.join(' ') : undefined
}

/** The forget an entry writes down, or undefined for one this build did not write. */
export function forgetOf (entry: string): Forget | undefined {
  if (entry === ALL_SITES) return { kind: 'every-site' }
  const [kind, ...words] = entry.split(' ')
  if (words.length === 0 || words.some((word) => word.length === 0)) return undefined
  if (kind === PRINCIPALS) return { kind: 'principals', principals: words }
  const [origin, ...keeping] = words
  return kind === SITE && origin !== undefined ? { kind: 'site', origin, keeping: keeping.map((word) => restored(origin, word)) } : undefined
}

/** The list kept beside the connections file at `file`, read when first used. */
export function createConnectionsOwed (file: string, log: Log): ConnectionsOwed {
  const list = createChoicesOwed(file, { store: 'connections-owed', what: 'The forgets owed to the wallet connections', file: CONNECTIONS_OWED_FILE }, log)
  return {
    owe: (forget) => {
      if (forget.kind === 'principals' && forget.principals.length === 0) return true
      const entry = entryOf(forget)
      return entry !== undefined && list.owe(entry)
    },
    pay: (make) => {
      list.pay((entry) => {
        const forget = forgetOf(entry)
        if (forget === undefined) throw new Error('this version does not know how to make it')
        make(forget)
      })
    },
    clear: list.clear
  }
}
