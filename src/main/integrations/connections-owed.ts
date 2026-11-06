// The integrations a Delete removed whose wallet connections and address choices it could not forget yet (the wallet could not read its file), by site, kept
// beside the registry so a Delete made after a restart still pays them, whether or not the record that made the site's other integrations unclear is still
// there. A site is written down when its integration was removed, and dropped once the wallet forgot them. A private session keeps the list in memory only.
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { INTEGRATIONS_DIR, isRecord, readStoredFile } from './stored-file.js'
import type { Log } from './stored-file.js'

export const CONNECTIONS_OWED_FILE = 'connections-owed.json'

const VERSION = 1
const MAX_SITES = 200
const MAX_PRINCIPALS = 64
const MAX_LENGTH = 2048

export interface ConnectionsOwed {
  /** The principals of the integrations removed from `origin` whose connections and address choices are owed a forget. */
  of: (origin: string) => readonly string[]
  /** Writes down that these principals of `origin` are owed. False when the file could not be written: they are owed for this run all the same. */
  add: (origin: string, principals: readonly string[]) => boolean
  /** Writes down that the wallet forgot what `origin` was owed. False when the file could not be written: a start would ask again, which forgets nothing twice. */
  drop: (origin: string) => boolean
}

export interface ConnectionsOwedOptions {
  /** The profile folder; absent, nothing is written. */
  readonly userData: string | undefined
  readonly log?: Log
}

const isOwed = (principal: unknown, origin: string): principal is string => {
  if (typeof principal !== 'string' || principal.length > MAX_LENGTH) return false
  const parsed = parsePrincipal(principal)
  return parsed?.kind === 'integration' && parsed.origin === origin
}

function readOwed (path: string, log: Log): Map<string, string[]> {
  const owed = new Map<string, string[]>()
  const read = readStoredFile(path, VERSION, log)
  if (read.kind !== 'read' || !isRecord(read.file['sites'])) return owed
  for (const [origin, principals] of Object.entries(read.file['sites'])) {
    if (owed.size >= MAX_SITES || origin.length > MAX_LENGTH || !Array.isArray(principals)) continue
    const valid = [...new Set((principals as unknown[]).filter((each): each is string => isOwed(each, origin)))].slice(0, MAX_PRINCIPALS)
    if (valid.length > 0) owed.set(origin, valid)
  }
  return owed
}

export function createConnectionsOwed (options: ConnectionsOwedOptions): ConnectionsOwed {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, CONNECTIONS_OWED_FILE)
  const owed: Map<string, string[]> = path === undefined ? new Map() : readOwed(path, log)
  const write = (): boolean => {
    if (path === undefined || options.userData === undefined) return true
    try {
      mkdirSync(join(options.userData, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      writeFileAtomic(path, JSON.stringify({ version: VERSION, sites: Object.fromEntries(owed) }))
      return true
    } catch (error) {
      log(`[integrations] the connections owed could not be saved: ${String(error)}`)
      return false
    }
  }
  return {
    of: (origin) => owed.get(origin) ?? [],
    add: (origin, principals) => {
      const wanted = principals.filter((principal) => isOwed(principal, origin))
      if (wanted.length === 0) return true
      if (!owed.has(origin) && owed.size >= MAX_SITES) return false
      owed.set(origin, [...new Set([...owed.get(origin) ?? [], ...wanted])].slice(-MAX_PRINCIPALS))
      return write()
    },
    drop: (origin) => {
      if (!owed.delete(origin)) return true
      return write()
    }
  }
}
