// The words and the shapes the connections file's unread part is told in: the report notes (fixed words, no path), the sentences of the wallet page, and what a
// Delete or Clear data throws when the file was not read. `./connections.ts` decides what is unread; this file only says it.

/** The words of a report when the file is left as it is: what Orivon does instead, how long a switch-off lasts, and where the way out is. */
export const CONNECTIONS_BLOCKED_WORDS = 'Orivon could not read which wallet connections you switched off. It connects no site on its own, answers hold this time only, and a new switch-off lasts until it restarts. See Wallet > Connections.'

/** The words of a report when a change to the file could not be saved. */
export const CONNECTIONS_UNSAVED_WORDS = 'Orivon could not save a change to the wallet connections file, so the change holds only until Orivon restarts. See Wallet > Connections.'

/** The words of a report when a Delete or Clear data of wallet connections met a file that is left as it is: the address choices went, the rest is written down. */
export const CONNECTIONS_OWED_WORDS = 'A Delete or Clear data of wallet connections met a file Orivon cannot read. The address choices were forgotten; the connections are forgotten from the file at the first start that can read it.'

/** The words of a report when what a Delete or Clear data wrote down was dropped without being made: the file it was to forget from was set aside, or every site was forgotten. */
export const CONNECTIONS_OWED_DROPPED_WORDS = 'A written-down Delete or Clear data of wallet connections was dropped: its file was set aside, or every site was forgotten. A copy made by a set-aside still holds what that file did.'

/** The words of a report when what a Delete or Clear data wrote down could not be finished at a start that read the file: it was not made, or it was and could not be taken off the list. */
export const CONNECTIONS_OWED_UNPAID_WORDS = 'A Delete or Clear data of wallet connections that was written down could not be finished at this start, and is tried again at the next. It takes nothing made since. See Wallet > Connections.'

/** What the wallet page says when a change to the file could not be saved. */
export const UNSAVED_PAGE_WORDS = 'Orivon could not save a change to the wallet connections file: the disk refused it, or the file would be larger than a start of Orivon reads. The change holds until Orivon restarts.'

/** The words of a report when a switch-off could not be remembered, because the file holds the most it can for the site. */
export const CONNECTIONS_FULL_WORDS = 'Orivon could not remember a switch-off: the wallet connections file is full for it. The connection ended, but a site that rates Level 4 may connect again. See Wallet > Connections.'

/** What the wallet page says when a switch-off could not be remembered. */
export const FULL_PAGE_WORDS = 'Orivon could not remember a switch-off: the connections file holds the most records it can, or the most switched-off groups for that site. The connection ended, but a site that rates Level 4 may connect again. Make room by deleting a site you no longer use, then switch this one off again.'

/** The words of a report when the file holds items this build does not use: how many, whom they may name, and where the way out is. */
export function connectionsKeptWords (count: number, everySite: boolean): string {
  const plural = count !== 1
  const who = everySite ? 'No site is connected on its own' : plural ? 'The sites they may name are not connected on their own' : 'The site it may name is not connected on its own'
  return `Orivon keeps ${String(count)} ${plural ? 'items' : 'item'} of the connections file it does not use. ${who}, answers hold this time only, and Wallet > Connections can set ${plural ? 'them' : 'it'} aside.`
}

/** What the wallet page says of the file as a whole when it is left as it is. */
export function wholeFileWords (copied: boolean): string {
  return `Orivon could not read the file that says which wallet connections you switched off${copied ? ', and kept a copy of it beside it' : ''}. It does not know what you switched off for any site, so no site is connected on its own and an answer holds for this time only; a connection already remembered stays. A connection you switch off ends at once, but Orivon remembers that you switched it off only until it restarts. The file is left as it is until you set it aside.`
}

/** What the wallet page says of the items of the file that are kept and not used. */
export function keptRecordsWords (count: number, everySite: boolean): string {
  const plural = count !== 1
  const who = everySite ? 'no site is connected on its own' : `${plural ? 'the sites they may name are' : 'the site it may name is'} not connected on ${plural ? 'their' : 'its'} own`
  return `The file holds ${String(count)} ${plural ? 'items' : 'item'} that this version of Orivon does not use. ${plural ? 'They are' : 'It is'} kept as written, because ${plural ? 'they' : 'it'} may hold what you switched off. Until ${plural ? 'they are' : 'it is'} set aside, ${who}, no Allow on this site is offered there, and each answer holds for this time only. A connection already remembered stays.`
}

/** One item of the file as the wallet page lists it: the site it may stand for, and why it is not used. */
export interface UnreadItem {
  readonly names: string
  readonly why: string
}

/** What the file holds that this build does not use, for the wallet page. */
export interface UnreadReading {
  /** `file`: the file as a whole is not one this build reads. `records`: it reads the file and keeps these items as written. `unsaved`: it holds nothing it cannot use, but a change could not be written. */
  readonly kind: 'file' | 'records' | 'unsaved'
  /** For `file`, whether a copy was made beside it when it was found. */
  readonly copied: boolean
  /** How many items are kept: records in a form it does not know, repeats, records past the most it holds, records with a key it does not know, and the file's own members as one. */
  readonly count: number
  /** The first of them, in the order of the file. */
  readonly items: readonly UnreadItem[]
  /** Whether the marks of every site are not known: the whole file is unread, or an item names no site that can be told, or the file has a member it does not know. */
  readonly everySite: boolean
  readonly words: string
}

/** What `setAside` came to. */
export type SetAsideResult =
  | { readonly ok: true, readonly copy: string, readonly items: number }
  | { readonly ok: false, readonly reason: 'nothing' | 'copy-failed' | 'not-saved' }

/** Thrown by a Delete or Clear data step when the file was not read and the forget could not be written down either: nothing was forgotten, and a second try cannot do better until the file is set aside. */
export class ConnectionsNotRead extends Error {}

/** Thrown by a Delete or Clear data step when the file was not read but the forget was written down: the address choices and what this run holds are forgotten, the file's part is made at the first start that reads it. */
export class ConnectionsOwed extends ConnectionsNotRead {
  /** What Clear data looks for in an error to tell a forget written down from one that failed. */
  readonly owed = true
}
