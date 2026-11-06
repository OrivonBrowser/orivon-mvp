// The forgets of a store of the person's choices that its file being left as it is kept from being made, written down beside the file and made
// at the first load that can read it: a Delete or a clear that was refused then is not forgotten, and the choice it was to take out does not
// come back live when the file can be read again. The list is the one the releases owed are kept in, with the entries `owe` writes.

import { dirname, join } from 'node:path'
import { createOwedList } from './releases-owed.js'
import type { OwedWords, ReleasesOwed } from './releases-owed.js'
import type { Log } from './stored-file.js'

/** The entry of a forget of every site. */
export const ALL_SITES = '*'

export interface ChoicesOwed {
  /** Writes `entry` down; false when the file of the list does not hold it afterwards. */
  readonly owe: (entry: string) => boolean
  /** Makes each forget owed with `forget` (which throws when it could not be made and kept), then takes it off the list. Never throws. */
  readonly pay: (forget: (entry: string) => void) => void
  /** Takes every entry off the list: what they were to forget is gone. Returns how many there were. */
  readonly clear: () => number
}

/** The list kept beside `filePath` in a file of its own (absent: in memory only), read when first used. */
export function createChoicesOwed (filePath: string | null, words: OwedWords, logTo: Log): ChoicesOwed {
  let list: ReleasesOwed | undefined
  const owed = (): ReleasesOwed => (list ??= createOwedList(filePath === null ? undefined : join(dirname(filePath), words.file), words, logTo))
  return {
    owe: (entry) => owed().add(entry),
    pay: (forget) => {
      try {
        const debts = owed()
        for (const entry of debts.list()) {
          try {
            forget(entry)
          } catch (error) {
            logTo(`[${words.store}] ${words.what.toLowerCase()} could not be made: ${error instanceof Error ? error.message : String(error)}`)
            continue
          }
          debts.drop(entry)
        }
      } catch (error) {
        logTo(`[${words.store}] ${words.what.toLowerCase()} could not be paid: ${error instanceof Error ? error.message : String(error)}`)
      }
    },
    clear: () => {
      const debts = owed()
      const entries = debts.list()
      for (const entry of entries) debts.drop(entry)
      return entries.length
    }
  }
}
