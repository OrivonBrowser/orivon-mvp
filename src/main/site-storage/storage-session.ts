// The session a site's own tab runs in, found without making one: the hidden document must read the storage the
// site wrote, which lives in exactly that session.
import { app, session } from 'electron'
import type { Session } from 'electron'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { ensureSiteSession } from '../route/site-routes.js'
import { couldRunAsWebsite } from '../shell/app-session.js'
import { partitionForTarget } from '../shell/tab-partition.js'

export interface StorageSessionSource {
  /** The origins whose pin is on disk. */
  pinnedOrigins: () => Promise<readonly string[]>
  /** Whether a pinned app at the origin has a partition of its own: an app that runs where websites run has none. */
  hasOwnPartition: (origin: string) => boolean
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
}

const realSource = (): StorageSessionSource => ({
  pinnedOrigins: async () => await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins(),
  hasOwnPartition: (origin) => !couldRunAsWebsite(origin),
  fromPartition: (partition) => session.fromPartition(partition),
  defaultSession: () => session.defaultSession,
  livePartition: (origin) => partitionForTarget(`${origin}/`),
  ensure: (partition) => { ensureSiteSession(partition, false) }
})

/**
 * The session `origin`'s storage is in: the app's partition when its pin is on disk or it is being served and it has a partition
 * of its own, a website's tunnel profile when it has one (an app that runs where websites run among them), else the shared default
 * session. A partition is only ever fetched for an origin that has one, so asking about an unknown origin creates nothing.
 */
export async function storageSessionFor (origin: string, source: StorageSessionSource = realSource()): Promise<Session> {
  if ((await source.pinnedOrigins()).includes(origin) && source.hasOwnPartition(origin)) return source.fromPartition(partitionFor(origin))
  const live = source.livePartition(origin)
  if (live === undefined) return source.defaultSession()
  source.ensure(live)
  return source.fromPartition(live)
}
