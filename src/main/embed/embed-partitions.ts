// Which sessions of shown pages (`embedPartitionFor`) this profile has on disk, so clearing browsing data reaches
// every one that was ever made, including an app's whose grant is gone, without making an empty one to ask.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { session } from 'electron'
import { partitionHash } from '../../broker/grants/origin-hash.js'
import { embedPartitionFor } from './embed-guard.js'
import { knownTunnels } from '../route/tunnel-keys.js'

const SHOWN = /^(?:embed|e-[a-z]{3})-[0-9a-f]+$/
/** What earlier builds named the sessions of the pages an app showed through a tunnel, with the hash of its origin: no page runs in them, and what they stored is still there. */
const EARLIER = /^persist:e-[a-z]{3}-([0-9a-f]+)$/

/** The `persist:` names of the shown-page sessions that exist; only `appOrigins`' own when given. */
export function shownPagePartitions (userDataPath: string, appOrigins?: readonly string[]): string[] {
  let folders: string[]
  try {
    folders = readdirSync(join(userDataPath, 'Partitions'))
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw error
  }
  const made = folders.filter((name) => SHOWN.test(name)).map((name) => `persist:${name}`)
  if (appOrigins === undefined) return made
  const wanted = new Set(appOrigins.flatMap((origin) => [undefined, ...knownTunnels()].map((tunnel) => embedPartitionFor(origin, tunnel))))
  const hashes = new Set(appOrigins.map(partitionHash))
  return made.filter((name) => wanted.has(name) || hashes.has(EARLIER.exec(name)?.[1] ?? ''))
}

/** Takes everything the pages shown under the grants of the integration `principal` stored, for an integration that is being removed. */
export async function clearShownPages (userDataPath: string, principal: string): Promise<void> {
  for (const name of shownPagePartitions(userDataPath, [principal])) {
    const shown = session.fromPartition(name)
    await shown.closeAllConnections()
    await shown.clearStorageData()
    await shown.clearData()
  }
}
