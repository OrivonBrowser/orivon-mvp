// The forgets of a store of the person's choices that its file being left as it is kept from being made, written down beside the file and made
// at the first load that can read it: a Delete or a clear that was refused then is not forgotten, and the choice it was to take out does not
// come back live when the file can be read again. The list is the one the releases owed are kept in, with the entries `owe` writes. An entry whose second word is
// `@<ms>` is a forget written down at that time; written down again, it leaves the list once, with the newest time.

import { dirname, join } from 'node:path'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { createOwedList, filesOf } from './releases-owed.js'
import type { OwedList, OwedWords } from './releases-owed.js'
import type { Log } from './stored-file.js'

/** The entry of a forget of every site. */
export const ALL_SITES = '*'

/** Thrown by a Delete or a clear whose forget the file being left as it is kept from making, and that was written down to be made at the first start that reads it. */
export class ForgetOwed extends Error {
  /** What Clear data looks for in an error to tell a forget written down from one that failed. */
  readonly owed = true
}

/** Thrown by a clear of every site that finished its own work but left a forget this store owes unpaid, or a list it cannot read: every choice for a site they may name stays refused until a restart or the files are moved. */
export class ForgetStuck extends Error {
  /** What Clear data looks for in an error to name the failure by its cause. */
  readonly stuck = true
}

/** What a payment did: the entries it made and took off the list, the ones it made that stay on it because the file of the list could not be written, and the ones that could not be made. */
export interface Paid {
  readonly made: number
  readonly stuck: number
  readonly failed: number
}

const STAMP = /^@(\d{1,15})$/

/** The time an entry says it was written down at (its second word, `@<ms>`) and the entry without it, or undefined for an entry that says none. */
export function stampOf (entry: string): { readonly at: number, readonly rest: string } | undefined {
  const [kind, stamp, ...words] = entry.split(' ')
  const match = STAMP.exec(stamp ?? '')
  return match === null ? undefined : { at: Number(match[1]), rest: [kind, ...words].join(' ') }
}

/** The entry that says `words` (a kind, then what it names) was written down at `at`: the time goes second, where `stampOf` reads it. */
export function stamped (words: readonly string[], at: number): string {
  const [kind, ...rest] = words
  return [kind, `@${String(at)}`, ...rest].join(' ')
}

export interface ChoicesOwed {
  /** Writes `entry` down; false when the file of the list does not hold it afterwards. An entry that is the same as one on the list apart from its time takes its place in one write: the list keeps the newest, which takes all the older took. */
  readonly owe: (entry: string) => boolean
  /** Makes each forget owed with `forget` (which throws when it could not be made and kept), then takes it off the list. An entry `forget` threw for stays, and is counted as failed. Never throws. */
  readonly pay: (forget: (entry: string) => void) => Paid
  /** Takes every entry off the list: what they were to forget is gone. Returns how many came off, which is fewer than there were when the file of the list could not be written. */
  readonly clear: () => number
  /** How many entries are on the list. */
  readonly count: () => number
  /** The entries on the list, the oldest first. */
  readonly entries: () => readonly string[]
  /** Whether a forget stays on the list or the list cannot be read: a choice for a site one may name is refused until they are made. */
  readonly pending: () => boolean
  /** Whether the file of the list could not be read: a forget may be owed that `entries` does not show, so nothing can be said to be free of one. */
  readonly unreadable: () => boolean
  /**
   * Why a choice for a site is not to be kept while a forget of its choices is not finished, or undefined when none is: `owed` when an entry `names` is on the list after `makeAgain` made
   * the forgets once more, `unreadable` when the list cannot be read and a forget may be owed to any site. A choice carries no time, so a forget made again at a later start could not
   * tell it from what the forget was for, and would take it.
   */
  readonly unfinished: (names: (entry: string) => boolean, makeAgain: () => void) => 'owed' | 'unreadable' | undefined
}

/** What a person is told of a refusal that lasts until a forget this store owes is made, or the list of them can be read: the way out is a restart, and then both files. */
export const restartWords = (words: OwedWords): string =>
  `Restart Orivon; if this stays, move ${words.storeFile === undefined ? words.file : `both ${filesOf(words)}`} out of your profile folder.`

/** Why a choice for a site is not kept while a forget of its choices is not finished (`ChoicesOwed.unfinished`), in words the person reads. */
export const unfinishedWords = (why: 'owed' | 'unreadable', words: OwedWords): string =>
  `${why === 'owed' ? 'A Delete or Clear data of the choices for this site could not be finished' : 'The list of forgets this store still owes could not be read'}, so this choice was not kept. ${restartWords(words)}`

/** What a clear that left a forget owed, or a list it cannot read, fails with: every choice for a site such a forget may name stays refused. */
export const STILL_OWED_WORDS = 'the forgets this store still owes could not be cleared or read, so a choice for a site they may name is still refused'

/** What a store of choices says to a report about its unpaid forgets: a choice for a site one names is refused until they are paid. */
export const UNPAID_REFUSES_CHOICES = 'A choice for a site they name is not kept until they are.'

/** Tells a report, in fixed words and a count, that forgets were made again at a start and could not be finished, and what that means for the store (`consequence`, a sentence); a start that finished them tells nothing. */
export function noteUnpaid (paid: Paid, words: OwedWords, consequence: string): void {
  const unfinished = paid.stuck + paid.failed
  if (unfinished === 0) return
  noteProblem({ area: words.store, summary: `${words.what}: ${String(unfinished)} could not be finished at this start and are tried again at the next. ${consequence}`, code: 'owed-unpaid', detail: filesOf(words) })
}

/** The list kept beside `filePath` in a file of its own (absent: in memory only), read when first used. */
export function createChoicesOwed (filePath: string | null, words: OwedWords, logTo: Log): ChoicesOwed {
  let list: OwedList | undefined
  const owed = (): OwedList => (list ??= createOwedList(filePath === null ? undefined : join(dirname(filePath), words.file), words, logTo))
  return {
    owe: (entry) => {
      const debts = owed()
      const written = stampOf(entry)
      if (written === undefined) return debts.add(entry)
      const same = debts.list().filter((other) => other !== entry && stampOf(other)?.rest === written.rest)
      // One of them is newer, so it already takes all this one would.
      if (same.some((other) => (stampOf(other)?.at ?? 0) > written.at)) return true
      return same.length === 0 ? debts.add(entry) : debts.replace(same, entry)
    },
    pay: (forget) => {
      let made = 0
      let stuck = 0
      let failed = 0
      try {
        const debts = owed()
        for (const entry of debts.list()) {
          try {
            forget(entry)
          } catch (error) {
            logTo(`[${words.store}] ${words.what.toLowerCase()} could not be made: ${error instanceof Error ? error.message : String(error)}`)
            failed += 1
            continue
          }
          if (debts.drop(entry)) {
            made += 1
          } else {
            stuck += 1
            logTo(`[${words.store}] ${words.what.toLowerCase()} were made but could not be taken off the list, so they are made again at the next start`)
          }
        }
      } catch (error) {
        logTo(`[${words.store}] ${words.what.toLowerCase()} could not be paid: ${error instanceof Error ? error.message : String(error)}`)
      }
      return { made, stuck, failed }
    },
    clear: () => {
      const debts = owed()
      const entries = debts.list()
      const dropped = entries.filter((entry) => debts.drop(entry)).length
      if (dropped < entries.length) logTo(`[${words.store}] ${String(entries.length - dropped)} of ${words.what.toLowerCase()} could not be taken off the list, and stay on it`)
      return dropped
    },
    count: () => owed().list().length,
    entries: () => owed().list(),
    pending: () => owed().unreadable() || owed().list().length > 0,
    unreadable: () => owed().unreadable(),
    unfinished: (names, makeAgain) => {
      const debts = owed()
      if (debts.unreadable()) return 'unreadable'
      if (debts.list().some(names)) makeAgain()
      return debts.list().some(names) ? 'owed' : undefined
    }
  }
}
