// What the integrations' own records name, for the store's sweep: every hash written anywhere in `installed.json` and `grants.json` of the profile
// and in the copies of them set aside as unreadable (any file that begins with either name and a dot), whatever this build can make of the text.
// A copy such a record names is not stray: an integration may run it.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from '../integrations/stored-file.js'
import { NO_NAMES, joinNames, namesInFile } from './hash-names.js'
import type { Names } from './hash-names.js'

/** The files of the integrations' folder that hold records: the two, and every copy set aside of either. */
const holdsRecords = (name: string): boolean => [INSTALLED_FILE, GRANTS_FILE].some((file) => name === file || (name.startsWith(`${file}.`) && !name.endsWith('.tmp')))

/** What the records under the profile folder `userData` name; undefined when a file is there and cannot be told (too large, unreadable, not text). */
export function namesOfIntegrations (userData: string): Names | undefined {
  const folder = join(userData, INTEGRATIONS_DIR)
  let files: string[]
  try {
    files = readdirSync(folder).filter(holdsRecords)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? NO_NAMES : undefined
  }
  const all: Names[] = []
  for (const file of files) {
    const names = namesInFile(join(folder, file))
    if (names === undefined) return undefined
    all.push(names)
  }
  return joinNames(...all)
}
