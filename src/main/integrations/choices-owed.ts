// The forgets of a store of the person's choices that its file being left as it is kept from being made, written down beside the file and made
// at the first load that can read it: a Delete or a clear that was refused then is not forgotten, and the choice it was to take out does not
// come back live when the file can be read again. The list is the one the releases owed are kept in, with the entries `owe` writes.

import { dirname, join } from 'node:path'
import { createOwedList } from './releases-owed.js'
import type { OwedWords, ReleasesOwed } from './releases-owed.js'
import type { Log } from './stored-file.js'

/** The entry of a forget of every site. */
export const ALL_SITES = '*'

/** What a payment did: the entries it made and took off the list, and the ones it made that stay on it, because the file of the list could not be written. */
export interface Paid {
  readonly made: number
  readonly stuck: number
}

export interface ChoicesOwed {
  /** Writes `entry` down; false when the file of the list does not hold it afterwards. */
  readonly owe: (entry: string) => boolean
  /** Makes each forget owed with `forget` (which throws when it could not be made and kept), then takes it off the list. An entry `forget` threw for stays and is in neither count. Never throws. */
  readonly pay: (forget: (entry: string) => void) => Paid
  /** Takes every entry off the list: what they were to forget is gone. Returns how many came off, which is fewer than there were when the file of the list could not be written. */
  readonly clear: () => number
  /** How many entries are on the list. */
  readonly count: () => number
}

/** The list kept beside `filePath` in a file of its own (absent: in memory only), read when first used. */
export function createChoicesOwed (filePath: string | null, words: OwedWords, logTo: Log): ChoicesOwed {
  let list: ReleasesOwed | undefined
  const owed = (): ReleasesOwed => (list ??= createOwedList(filePath === null ? undefined : join(dirname(filePath), words.file), words, logTo))
  return {
    owe: (entry) => owed().add(entry),
    pay: (forget) => {
      let made = 0
      let stuck = 0
      try {
        const debts = owed()
        for (const entry of debts.list()) {
          try {
            forget(entry)
          } catch (error) {
            logTo(`[${words.store}] ${words.what.toLowerCase()} could not be made: ${error instanceof Error ? error.message : String(error)}`)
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
      return { made, stuck }
    },
    clear: () => {
      const debts = owed()
      const entries = debts.list()
      const dropped = entries.filter((entry) => debts.drop(entry)).length
      if (dropped < entries.length) logTo(`[${words.store}] ${String(entries.length - dropped)} of ${words.what.toLowerCase()} could not be taken off the list, and stay on it`)
      return dropped
    },
    count: () => owed().list().length
  }
}
