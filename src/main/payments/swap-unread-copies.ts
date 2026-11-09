// The copies of the swaps file that cannot be read: a lock held by a scan or a sync client, or a name that is no file. They may name any refund index, so the counter goes a long way
// past them, once for each copy: the names the counter already went past are kept in a file beside the swaps file, so that a copy that stays unreadable does not cost it again at every start.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'

/** The file beside the swaps file that names the unreadable copies the refund counter already went past. */
export const SWAP_SKIPPED_FILE = 'boltz-swaps.json.skipped'
const MAX_NAMES = 256
const MAX_NAME_CHARS = 200

/** The words of a report when copies of the swaps file could not be read at start. */
export const swapsCopyUnreadableWords = (count: number): string =>
  `${count === 1 ? 'A copy' : `${String(count)} copies`} of Orivon's file of Lightning swaps beside it could not be read, so the refund indexes ${count === 1 ? 'it' : 'they'} may name are not known: the counter goes a long way past them, once for each copy, and a swap that was only in ${count === 1 ? 'it' : 'one'} is not refunded by this version. A copy that can be read is read at the next start.`

/** The names the file holds; none when it is absent or is not a list of names, which only costs the jump again. */
export function readSkipped (dir: string): ReadonlySet<string> {
  try {
    const parsed: unknown = JSON.parse(readFileSync(join(dir, SWAP_SKIPPED_FILE), 'utf8'))
    return new Set(Array.isArray(parsed) ? parsed.filter((name): name is string => typeof name === 'string' && name.length <= MAX_NAME_CHARS).slice(0, MAX_NAMES) : [])
  } catch {
    return new Set()
  }
}

/** Keeps the names; false, with a line in the log, when the file could not be written. */
export function writeSkipped (dir: string, names: readonly string[], log: (message: string) => void): boolean {
  try {
    writeFileAtomic(join(dir, SWAP_SKIPPED_FILE), JSON.stringify(names.slice(0, MAX_NAMES)), 0o600)
    return true
  } catch (error) {
    log(`[payments] the copies the refund counter went past could not be noted: ${(error as Error).message}`)
    return false
  }
}
