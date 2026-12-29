// What the integrations' own records leave in doubt about a shared copy, for the store: the hashes they write anywhere in `installed.json` and
// `grants.json` of the profile and in the copies of them set aside (any file that begins with either name and a dot), and whether one of them is in
// doubt. A record is in doubt when this build keeps it as written without reading it (a row or a grant it cannot read, a key it does not know, a
// file it cannot use), and so is a value that could encode a hash this build does not read. A copy such a record names is not stray: an
// integration may run it.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { parseInstalledEntries } from '../integrations/entry-codec.js'
import { parseGrants } from '../integrations/grant-store.js'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, readStoredFile } from '../integrations/stored-file.js'
import { keepGrantExtras } from '../integrations/unread-grants.js'
import { keepExtras } from '../integrations/unread-rows.js'
import { NO_NAMES, joinNames, namesInFile } from './hash-names.js'
import type { Names } from './hash-names.js'

const FILE_VERSION = 1

/** The files of the integrations' folder that hold records: the two, and every copy set aside of either. */
const holdsRecords = (name: string): boolean => [INSTALLED_FILE, GRANTS_FILE].some((file) => name === file || (name.startsWith(`${file}.`) && !name.endsWith('.tmp')))

/**
 * Whether the file `name` holds a record this build keeps as written, a key or a member it does not know, or an item it drops. A copy of either file set aside
 * is such a file by being unusable, so it is in doubt. A file that cannot be used as a whole cannot be told.
 */
function keepsUnread (folder: string, name: string): boolean {
  const read = readStoredFile(join(folder, name), FILE_VERSION, () => {}, { setAside: false, list: name === INSTALLED_FILE ? 'entries' : 'grants' })
  if (read.kind === 'absent') return false
  if (read.kind === 'unreadable') return true
  if (name === INSTALLED_FILE) {
    const list = read.file['entries'] as unknown[]
    const parsed = parseInstalledEntries(list)
    const extra = keepExtras(list, read.text, parsed.entries, parsed.indexes)
    return parsed.unread.length > 0 || parsed.dropped > 0 || extra.extras.size > 0 || extra.top !== ''
  }
  const list = read.file['grants'] as unknown[]
  const parsed = parseGrants(list)
  const extra = keepGrantExtras(list, read.text, parsed.grants, parsed.indexes)
  return parsed.unread.length > 0 || parsed.dropped > 0 || extra.extras.size > 0 || extra.top !== ''
}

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
    const kept = file === INSTALLED_FILE || file === GRANTS_FILE ? keepsUnread(folder, file) : true
    all.push(kept ? { ...names, blind: true } : names)
  }
  return joinNames(...all)
}
