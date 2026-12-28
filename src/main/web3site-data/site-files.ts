// Where a site's own files live (the `fs` capability's root) and whether anything is there yet.
import { statSync } from 'node:fs'
import { join } from 'node:path'
import type { Manifest } from '../../contracts/manifest.js'
import type { BrokerFs } from '../../broker/fs-contracts.js'
import { appDataRoot, originHash } from '../../broker/grants/origin-hash.js'

export type FilesFolderState = 'exists' | 'none'

/** The folder `orivon.fs` confines the site to: `<userData>/app-data/<hash>/files`. */
export function filesFolderFor (userDataPath: string, origin: string): string {
  return join(appDataRoot(userDataPath, origin), 'files')
}

function isDirectory (path: string): boolean {
  try {
    return statSync(path).isDirectory()
  } catch {
    return false
  }
}

/** Whether the site has a files folder now. A folder in the layout `rootFor` moves off counts: opening it moves it. */
export function filesFolderState (userDataPath: string, origin: string): FilesFolderState {
  return isDirectory(filesFolderFor(userDataPath, origin)) || isDirectory(join(userDataPath, 'apps', originHash(origin), 'files')) ? 'exists' : 'none'
}

/** Makes the folder if it is not there, through the file system the broker confines the site to, so a folder in the old layout is moved first. Returns its path. */
export function ensureFilesFolder (fs: Pick<BrokerFs, 'rootFor'>, origin: string): string {
  return fs.rootFor(origin)
}

/** The quota the site declares for its files folder: the broker's manifest when it is registered this run, else the kept copy's. */
export async function declaredQuota (known: Promise<Manifest | undefined>, kept: () => Promise<Manifest | undefined>): Promise<number | undefined> {
  return ((await known) ?? await kept())?.capabilities.fs?.quotaBytes
}
