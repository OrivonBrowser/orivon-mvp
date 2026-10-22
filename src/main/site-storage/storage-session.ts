// The session a site's own tab runs in, found without making one: the hidden document must read the storage the
// site wrote, which lives in exactly that session.
import { app, session } from 'electron'
import type { Session } from 'electron'
import { partitionFor } from '../../broker/grants/origin-hash.js'
import { nodeLoaderStorage } from '../../loader/cache/node-storage.js'
import { sitePartitionForOrigin } from '../route/site-routes.js'

export interface StorageSessionSource {
  /** The origins whose pin is on disk. */
  pinnedOrigins: () => Promise<readonly string[]>
  /** The session of a partition name. Called only for a name a site is known to use. */
  fromPartition: (partition: string) => Session
  defaultSession: () => Session
  /** The partition of a website with its own tunnel setting, or undefined for the shared session. */
  websitePartition: (origin: string) => string | undefined
}

const realSource = (): StorageSessionSource => ({
  pinnedOrigins: async () => await nodeLoaderStorage(app.getPath('userData')).listPinnedOrigins(),
  fromPartition: (partition) => session.fromPartition(partition),
  defaultSession: () => session.defaultSession,
  websitePartition: (origin) => sitePartitionForOrigin(origin)
})

/**
 * The session `origin`'s storage is in: the app's partition when its pin is on disk, a website's tunnel profile
 * when it has one, else the shared default session. A partition is only ever fetched for an origin that has one,
 * so asking about an unknown origin creates nothing.
 */
export async function storageSessionFor (origin: string, source: StorageSessionSource = realSource()): Promise<Session> {
  if ((await source.pinnedOrigins()).includes(origin)) return source.fromPartition(partitionFor(origin))
  const profile = source.websitePartition(origin)
  return profile === undefined ? source.defaultSession() : source.fromPartition(profile)
}
