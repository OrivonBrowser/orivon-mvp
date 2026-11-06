// A JSON file of the integrations stores, read as untrusted text: the person can edit it, a crash can cut it, a later
// build can have written a newer version of it. A file that is there but cannot be used is copied beside itself, so
// whatever the person could mend is not lost when the store writes the file again.
import { copyFileSync, readFileSync, statSync } from 'node:fs'

export type Log = (message: string) => void

/** Where the stores keep their files, below the profile folder, and what the files are called. */
export const INTEGRATIONS_DIR = 'integrations'
export const BUILTINS_FILE = 'builtins.json'
export const INSTALLED_FILE = 'installed.json'
export const GRANTS_FILE = 'grants.json'
/** The newest revocation list fetched, and when the fetch last got an answer. */
export const REVOCATIONS_FILE = 'revocations.json'
export const REVOCATIONS_CHECKED_FILE = 'revocations-checked.json'
/** The first public key each installed Account answered, which the wallet keeps in its own folder of the profile (`../wallet/account-key-pins.ts`) and a private session is given a copy of. */
export const WALLET_DIR = 'wallet'
export const ACCOUNT_KEYS_FILE = 'account-keys.json'

/** A file larger than this is neither read nor set aside: nothing the stores keep comes near it. */
export const MAX_FILE_BYTES = 8 * 1024 * 1024

export type StoredFile =
  | { readonly kind: 'absent' }
  /** There, but not a file of this version. `kept` says whether a copy was made beside it; without one the store must not write over it. */
  | { readonly kind: 'unreadable', readonly kept: boolean }
  /** `text` is the file as it was read, for a store that must write back what it could not understand byte for byte. */
  | { readonly kind: 'read', readonly file: Readonly<Record<string, unknown>>, readonly text: string }

export function isRecord (value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/**
 * The file at `path` as an object whose `version` is `version` (a file that carries none is read with `undefined`). With `list` or `object`, the
 * member of that name must hold a list or an object: a file that does not is not usable, whatever else it says. Never throws.
 */
export function readStoredFile (path: string, version: number | undefined, log: Log, options: { readonly setAside?: boolean, readonly list?: string, readonly object?: string } = {}): StoredFile {
  const keep = options.setAside !== false
  let text: string
  try {
    if (statSync(path).size > MAX_FILE_BYTES) {
      log(`[integrations] ${path} is too large to read`)
      return { kind: 'unreadable', kept: false }
    }
    text = readFileSync(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'absent' }
    log(`[integrations] ${path} could not be read: ${String(error)}`)
    return { kind: 'unreadable', kept: false }
  }
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    return keep ? setAside(path, `is not usable: ${String(error)}`, log) : unkept(path, `is not usable: ${String(error)}`, log)
  }
  if (!isRecord(parsed) || (version !== undefined && parsed.version !== version)) return keep ? setAside(path, 'is not a file of a version this build reads', log) : unkept(path, 'is not a file of a version this build reads', log)
  if (options.list !== undefined && !Array.isArray(parsed[options.list])) return keep ? setAside(path, `holds no list of ${options.list}`, log) : unkept(path, `holds no list of ${options.list}`, log)
  if (options.object !== undefined && !isRecord(parsed[options.object])) return keep ? setAside(path, `holds no ${options.object} object`, log) : unkept(path, `holds no ${options.object} object`, log)
  return { kind: 'read', file: parsed, text }
}

/** Copies the file at `path` beside itself as `<path>.corrupt`, and says whether the copy was made: a store writes over the file only when it was. */
export function setAside (path: string, why: string, log: Log): StoredFile {
  try {
    copyFileSync(path, `${path}.corrupt`)
    log(`[integrations] ${path} ${why}; a copy is kept beside it`)
    return { kind: 'unreadable', kept: true }
  } catch (error) {
    log(`[integrations] ${path} ${why}, and no copy could be kept: ${String(error)}`)
    return { kind: 'unreadable', kept: false }
  }
}

function unkept (path: string, why: string, log: Log): StoredFile {
  log(`[integrations] ${path} ${why}`)
  return { kind: 'unreadable', kept: false }
}
