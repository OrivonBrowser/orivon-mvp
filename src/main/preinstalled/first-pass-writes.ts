// The writes of the first pass of a start, made durable together (`groupNewFiles`): only the three lists below, each of which the next start
// can lose or find empty with no harm. Every other file the pass writes, and every file anything else writes while it runs, is durable in the call.
import { join } from 'node:path'
import { groupNewFiles } from '../../broker/adapters/atomic-write.js'
import { RELEASES_OWED_FILE } from '../integrations/releases-owed.js'
import { INTEGRATIONS_DIR, PREINSTALLED_FILE } from '../integrations/stored-file.js'
import { CLAIMS_LANDED_FILE } from './claims-landed.js'

/**
 * Lost or empty, the record of the sites tried has them tried again, and one whose rows are held answers `present`; the releases owed are those
 * of an unfinished install, which the next try makes again over the same files; the claims are landed again. A file that says what a site holds
 * or may do is not one of these: nothing makes it again once the record says the site was added.
 */
const MADE_AGAIN = [PREINSTALLED_FILE, RELEASES_OWED_FILE, CLAIMS_LANDED_FILE]

/**
 * Runs `pass` with a group open over the profile's lists of `MADE_AGAIN`, and closes it however the pass ends. The answer of the pass does not
 * wait for the close, which says in one line how many files it made durable and how long that took.
 */
export async function withFirstPassWrites<T> (userData: string, pass: () => Promise<T>, log: (line: string) => void): Promise<T> {
  const paths = new Set(MADE_AGAIN.map((name) => join(userData, INTEGRATIONS_DIR, name)))
  const close = groupNewFiles((path) => paths.has(path))
  try {
    return await pass()
  } finally {
    const since = Date.now()
    close().then((files) => {
      if (files > 0) log(`[preinstalled] ${String(files)} files of the first pass were made durable in ${String(Date.now() - since)} ms`)
    }, (error: unknown) => { log(`[preinstalled] the files of the first pass were not made durable: ${String(error)}`) })
  }
}
