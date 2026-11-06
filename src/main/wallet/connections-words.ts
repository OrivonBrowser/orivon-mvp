// The words and the shapes the connections file's unread part is told in: the report notes (fixed words, no path), the sentences of the wallet page, and what a
// Delete or Clear data throws when the file was not read. `./connections.ts` decides what is unread; this file only says it.

/** The words of a report when the file is left as it is: what Orivon does instead, how long a switch-off lasts, and where the way out is. */
export const CONNECTIONS_BLOCKED_WORDS = 'Orivon could not read which wallet connections you switched off. It asks about every site, answers hold this time only, and a new switch-off lasts until it restarts. See Wallet > Connections.'

/** The words of a report when the file holds records this build does not use: how many, whom they may name, and where the way out is. */
export function connectionsKeptWords (count: number, everySite: boolean): string {
  const plural = count !== 1
  return `Orivon keeps ${String(count)} ${plural ? 'records' : 'record'} of the wallet connections file ${plural ? 'that it does' : 'it does'} not use, asks again about ${everySite ? 'every site' : `the sites ${plural ? 'they' : 'it'} may name`}, and keeps each answer for this time only. Wallet > Connections can set ${plural ? 'them' : 'it'} aside.`
}

/** What the wallet page says of the file as a whole when it is left as it is. */
export function wholeFileWords (copied: boolean): string {
  return `Orivon could not read the file that says which wallet connections you switched off${copied ? ', and kept a copy of it beside it' : ''}. It does not know what you switched off for any site, so it asks about every site and an answer holds for this time only. A connection you switch off ends at once, but Orivon remembers that you switched it off only until it restarts. The file is left as it is until you set it aside.`
}

/** What the wallet page says of the records of the file that are kept and not used. */
export function keptRecordsWords (count: number, everySite: boolean): string {
  const plural = count !== 1
  return `The file holds ${String(count)} ${plural ? 'records' : 'record'} that this version of Orivon does not use: ${plural ? 'each is' : 'it is'} in a form it does not know, repeats an earlier record or lies past the most it holds. Orivon keeps ${plural ? 'them' : 'it'} as written. Because ${plural ? 'they' : 'it'} may hold what you switched off, it asks again about ${everySite ? 'every site, since at least one names none that can be told' : `the sites ${plural ? 'they' : 'it'} may name`}, offers no Allow on this site there, and keeps each answer for this time only.`
}

/** One kept item as the wallet page lists it: the site it may stand for, and why it is not used. */
export interface UnreadItem {
  readonly names: string
  readonly why: string
}

/** What the file holds that this build does not use, for the wallet page. */
export interface UnreadReading {
  /** `file`: the file as a whole is not one this build reads. `records`: it reads the file and keeps these items as written. */
  readonly kind: 'file' | 'records'
  /** For `file`, whether a copy was made beside it when it was found. */
  readonly copied: boolean
  /** How many items are kept. */
  readonly count: number
  /** The first of them, in the order of the file. */
  readonly items: readonly UnreadItem[]
  /** Whether the marks of every site are not known: the whole file is unread, or an item names no site that can be told. */
  readonly everySite: boolean
  readonly words: string
}

/** What `setAside` came to. */
export type SetAsideResult =
  | { readonly ok: true, readonly copy: string, readonly records: number }
  | { readonly ok: false, readonly reason: 'nothing' | 'copy-failed' | 'not-saved' }

/** Thrown by a Delete or Clear data step when the file was not read: nothing was forgotten, and a second try cannot do better until the file is set aside. */
export class ConnectionsNotRead extends Error {}
