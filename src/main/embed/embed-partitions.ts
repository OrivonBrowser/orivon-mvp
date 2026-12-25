// Which sessions of shown pages (`embedPartitionFor`) this profile has on disk, so clearing browsing data reaches
// every one that was ever made, including an app's whose grant is gone, without making an empty one to ask.
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { embedPartitionFor } from './embed-guard.js'
import { TUNNEL_KINDS } from '../route/route-state.js'

const SHOWN = /^(?:embed|e-nym|e-prx)-[0-9a-f]+$/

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
  const wanted = new Set(appOrigins.flatMap((origin) => [undefined, ...TUNNEL_KINDS].map((tunnel) => embedPartitionFor(origin, tunnel))))
  return made.filter((name) => wanted.has(name))
}
