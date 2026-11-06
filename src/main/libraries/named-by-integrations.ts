// The copies the integrations' own records could name, for the store's sweep: every hash written anywhere in `installed.json` and `grants.json`
// of the profile, and in the copies of them set aside as unreadable, whatever this build can make of the text. A copy such a record names is not
// stray: an integration may run it.
import { readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, MAX_FILE_BYTES } from '../integrations/stored-file.js'
import { hashesIn } from './library-index.js'

const FILES = [INSTALLED_FILE, `${INSTALLED_FILE}.corrupt`, GRANTS_FILE, `${GRANTS_FILE}.corrupt`]

/** The hashes the records under the profile folder `userData` write; undefined when one of the files is there and cannot be read, so that what it names cannot be told. */
export function hashesNamedByIntegrations (userData: string): ReadonlySet<string> | undefined {
  const named = new Set<string>()
  for (const file of FILES) {
    try {
      const path = join(userData, INTEGRATIONS_DIR, file)
      if (statSync(path).size > MAX_FILE_BYTES) return undefined
      for (const hash of hashesIn(readFileSync(path, 'utf8'))) named.add(hash)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return undefined
    }
  }
  return named
}
