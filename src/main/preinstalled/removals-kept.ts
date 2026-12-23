// A record of the sites tried that is no longer JSON reads as a list where nothing was ever tried, which would add again, with its grants, every package the person removed. In a profile that is
// not new it is written again before any pass reads it: each listed site that holds a row as present, every other as removed, with its tries spent. The broken file is kept beside it. No Electron.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { markStoredFileBlocked, INTEGRATIONS_DIR, PREINSTALLED_FILE, readStoredFile } from '../integrations/stored-file.js'
import type { Log } from '../integrations/stored-file.js'
import { originOf } from '../integrations/install-entry-points.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { CARRIED_MOVES_FILE } from './carried-move.js'
import type { ListedSite } from './listed.js'
import { REMOVED, laterIdsOf, laterKey, rebuildPreinstallRecord } from './record.js'

export interface KeepRemovalsDeps {
  readonly userData: string
  readonly privateSession: boolean
  /** Every site the build lists, packets and vendored sites: one left out would read as never tried once the file is written. */
  readonly sites: readonly ListedSite[]
  readonly integrations: Pick<IntegrationsService, 'entries' | 'unusableFiles' | 'holdsUnreadable'>
  readonly log?: Log
}

const originsOf = (sites: readonly ListedSite[]): ReadonlyArray<{ readonly origin: string, readonly later: readonly string[] }> => sites.flatMap(({ site }) => {
  try {
    return [{ origin: originOf(site), later: laterIdsOf(site) }]
  } catch {
    // An address no site can have is refused where it is tried.
    return []
  }
})

export function keepRemovals ({ userData, privateSession, sites, integrations, log = (message) => { console.warn(message) } }: KeepRemovalsDeps): void {
  if (privateSession) return
  const folder = join(userData, INTEGRATIONS_DIR)
  const path = join(folder, PREINSTALLED_FILE)
  if (!existsSync(path)) return
  const read = readStoredFile(path, 1, log, { list: 'origins', ownNote: true })
  if (read.kind !== 'unreadable' || read.cause !== 'not-json') return
  const listed = originsOf(sites)
  // A list of integrations that cannot be used shows no row and says nothing of a removal, so the record is left as it is and no site is tried.
  if (integrations.unusableFiles().length > 0) {
    markStoredFileBlocked(path)
    return
  }
  const rows = new Set(integrations.entries().flatMap((row) => row.builtIn || row.origin === undefined ? [] : [row.origin]))
  for (const { origin } of listed) if (integrations.holdsUnreadable(origin)) rows.add(origin)
  if (rows.size === 0 && !existsSync(join(folder, CARRIED_MOVES_FILE))) return
  // Without the copy read back the file is not written over, and the record then answers that no site may be tried.
  if (!read.kept) return
  rebuildPreinstallRecord(userData, listed.flatMap(({ origin, later }) => {
    const outcome = rows.has(origin) ? 'present' : REMOVED
    return [origin, ...later.map((id) => laterKey(origin, id))].map((key) => ({ key, outcome }))
  }), log)
}
