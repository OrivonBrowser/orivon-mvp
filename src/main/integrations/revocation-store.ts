// The revocation list a profile keeps: the newest one fetched, beside the registry's files, and when the fetch last got an
// answer. A private session reads the copy it was given and writes nothing.
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { MAX_REVOCATION_BYTES, newestRevocations, parseRevocations, serializeRevocations } from '../../integrations/revocations.js'
import type { RevocationList } from '../../integrations/revocations.js'
import { INTEGRATIONS_DIR, REVOCATIONS_CHECKED_FILE, REVOCATIONS_FILE } from './stored-file.js'
import type { Log } from './stored-file.js'

function readJson (path: string, maxBytes: number, log: Log): unknown {
  try {
    if (statSync(path).size > maxBytes) {
      log(`[integrations] ${path} is too large to read`)
      return undefined
    }
    return JSON.parse(readFileSync(path, 'utf8')) as unknown
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[integrations] ${path} could not be read: ${String(error)}`)
    return undefined
  }
}

/** The list the profile fetched last, or undefined with none or one that does not read. Its date was checked when it was fetched. */
export function readCachedRevocations (userData: string, log: Log = () => {}): RevocationList | undefined {
  const raw = readJson(join(userData, INTEGRATIONS_DIR, REVOCATIONS_FILE), MAX_REVOCATION_BYTES, log)
  if (raw === undefined) return undefined
  const parsed = parseRevocations(raw, Number.POSITIVE_INFINITY)
  if (!parsed.ok) log(`[integrations] the cached revocation list is unusable: ${parsed.reason}`)
  return parsed.ok ? parsed.list : undefined
}

/** Keeps `list` for the next start. Throws when the disk refuses. */
export function writeCachedRevocations (userData: string, list: RevocationList): void {
  mkdirSync(join(userData, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
  writeFileAtomic(join(userData, INTEGRATIONS_DIR, REVOCATIONS_FILE), serializeRevocations(list))
}

/** The list in force at a start: the newer of the build's and the profile's. */
export function revocationsInForce (userData: string, bundled: RevocationList, log: Log = () => {}): RevocationList {
  return newestRevocations(bundled, readCachedRevocations(userData, log))
}

/** When the fetch last got an answer, in milliseconds since the epoch; 0 for never. */
export function readAnsweredAt (userData: string, log: Log = () => {}): number {
  const raw = readJson(join(userData, INTEGRATIONS_DIR, REVOCATIONS_CHECKED_FILE), 1024, log)
  const at = typeof raw === 'object' && raw !== null ? (raw as { answeredAt?: unknown }).answeredAt : undefined
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : 0
}

export function writeAnsweredAt (userData: string, at: number): void {
  mkdirSync(join(userData, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
  writeFileAtomic(join(userData, INTEGRATIONS_DIR, REVOCATIONS_CHECKED_FILE), JSON.stringify({ answeredAt: at }))
}
