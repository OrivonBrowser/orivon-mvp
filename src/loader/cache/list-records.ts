// Which origins have a given record file on disk: the startup enumeration of what `apps/` holds (pins, and consents
// whose pin has not landed). The directory name must be the hash of the origin the record itself claims.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { appRootDirectoryName } from './storage.js'

/**
 * The records of kind `fileName` the apps directory holds, each read and parsed once. `read` turns what a file parsed to into the
 * record, or undefined for one that is not a record of its kind; `originOf` says which origin a record claims, which must be the one
 * its folder is named for.
 */
export async function listRecords<T> (appsDir: string, fileName: string, read: (parsed: unknown, path: string) => T | undefined, originOf: (record: T) => string): Promise<readonly T[]> {
  let entries
  try {
    entries = await readdir(appsDir, { withFileTypes: true })
  } catch (error) {
    // ENOENT means no app has ever been installed on this machine: an empty list. Anything else is logged, since
    // this is a startup enumeration, not a per-request path.
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.error('[loader] failed to list the apps directory', appsDir, error)
    return []
  }
  const records: T[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const path = join(appsDir, entry.name, fileName)
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(await readFile(path, 'utf8'))
    } catch (error) {
      // No file is an install interrupted before the record was written, which is quiet; one that is there and is not JSON is reported.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') report(appsDir, entry.name, fileName, undefined)
      continue
    }
    // Without this cross-check, a record copied or hand-edited into a different app's directory would be handed
    // back as though it belonged there.
    const record = read(parsedJson, path)
    if (record !== undefined && appRootDirectoryName(originOf(record)) === entry.name) records.push(record)
    else report(appsDir, entry.name, fileName, parsedJson)
  }
  return records
}

/** `listRecords` for the callers that want the origins only: `originOf` reads the origin a parsed record claims, or undefined for one that is not a record of its kind. */
export async function listOriginsWithRecord (appsDir: string, fileName: string, originOf: (parsed: unknown) => string | undefined): Promise<readonly string[]> {
  return await listRecords(appsDir, fileName, originOf, (origin) => origin)
}

/** The files already reported this run, by where they are: the listing runs for every page that counts the installed apps, and a file is said once. */
const reported = new Set<string>()

/** The one line the report carries for a record this build skips: which kind of file, and the schema number it names; never the origin or any of its contents. */
function report (appsDir: string, folder: string, fileName: string, parsed: unknown): void {
  const schema = typeof parsed === 'object' && parsed !== null ? (parsed as { schema?: unknown }).schema : undefined
  const named = typeof schema === 'number' && Number.isSafeInteger(schema) && schema >= 0 && schema <= 999 ? `schema ${schema}` : 'no schema number'
  const line = `[loader] skipped a ${fileName} this build does not read (${named})`
  const key = `${appsDir}\0${folder}\0${line}`
  if (reported.has(key)) return
  reported.add(key)
  console.warn(line)
}
