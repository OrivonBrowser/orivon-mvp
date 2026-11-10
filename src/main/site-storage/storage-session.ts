// The session a site's own tab runs in, found without making one: the hidden document must read the storage the
// site wrote, which lives in exactly that session.
import { app, session } from 'electron'
import type { Session } from 'electron'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { ensureSiteSession } from '../route/site-routes.js'
import { runsAsWebsite } from '../shell/app-session.js'
import { partitionForTarget } from '../shell/tab-partition.js'

export interface StorageSessionSource {
  /** The origins whose pin is on disk. */
  pinnedOrigins: () => Promise<readonly string[]>
  /** The session of a partition name. Called only for a name a site is known to use. */
  fromPartition: (partition: string) => Session
  defaultSession: () => Session
  /**
   * The partition the origin's tab runs in this run without a pin on disk: its app partition when it is being served
   * (a verifier-served app before its pin lands), a website's tunnel profile, or undefined for the shared session.
   */
  livePartition: (origin: string) => string | undefined
  /** Prepares a profile session before use, as a tab does, so nothing it runs rides the system's proxy. */
  ensure: (partition: string) => void
  /** Whether the origin is an app that runs where websites run, so that what it wrote is in a website's session and its pin names no partition of its own. */
  runsAsWebsite?: (origin: string) => boolean
}

const realSource = (): StorageSessionSource => ({
  pinnedOrigins: async () => await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins(),
  fromPartition: (partition) => session.fromPartition(partition),
  defaultSession: () => session.defaultSession,
  livePartition: (origin) => partitionForTarget(`${origin}/`),
  ensure: (partition) => { ensureSiteSession(partition, false) },
  runsAsWebsite
})

/**
 * The session `origin`'s storage is in: the app's partition when its pin is on disk or it is being served, a
 * website's tunnel profile when it has one, else the shared default session. An app that runs where websites run
 * has no partition of its own, pinned or not. A partition is only ever fetched for an origin that has one,
 * so asking about an unknown origin creates nothing.
 */
export async function storageSessionFor (origin: string, source: StorageSessionSource = realSource()): Promise<Session> {
  if (source.runsAsWebsite?.(origin) !== true && (await source.pinnedOrigins()).includes(origin)) return source.fromPartition(partitionFor(origin))
  const live = source.livePartition(origin)
  if (live === undefined) return source.defaultSession()
  source.ensure(live)
  return source.fromPartition(live)
}
