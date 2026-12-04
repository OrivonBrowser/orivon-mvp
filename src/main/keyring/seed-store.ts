// Where Orivon's own identity seed lives, and how it survives a restart.
// ADR-0033, security-model.md's cross-platform note: no keyring reachable
// means the seed is generated fresh IN MEMORY every launch and NEVER
// written to disk in plaintext -- there is no third option. Pure
// (`SafeStorageLike` is injected), so this is tested against a real temp
// directory the way ../sessions/notification-decisions.ts already is, with
// no Electron import here at all; ./electron-keychain.ts is the thin real
// wiring over Electron's own `safeStorage`.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'

/** The one shape this file needs from Electron's `safeStorage` -- the
 * ASYNC trio only. The sync one can block the main process on a keyring
 * unlock prompt; this file never calls it. */
export interface SafeStorageLike {
  isAsyncEncryptionAvailable(): Promise<boolean>
  encryptStringAsync(plainText: string): Promise<Buffer>
  decryptStringAsync(encrypted: Buffer): Promise<{ shouldReEncrypt: boolean, result: string }>
  /** Electron has it on Linux only (electron.d.ts marks it `@platform linux`). */
  getSelectedStorageBackend?: () => string
}

/** Electron's own two names for "no real keyring is behind this backend"
 * (electron.d.ts's `getSelectedStorageBackend`). Anything else -- including
 * a name this file has never heard of -- is treated as a real keyring:
 * failing open here would mean failing OPEN on which backends persist a
 * plaintext-adjacent secret, the wrong direction for this decision. */
export const NO_REAL_KEYRING = new Set(['basic_text', 'unknown'])

/**
 * Whether `storage` keeps secrets with a real OS keyring, once it says encryption is available. macOS and Windows
 * always encrypt with one (the Keychain, DPAPI). On Linux the backend may be Chromium's plain-text fallback, and a
 * backend this file cannot read counts as none.
 */
export function hasRealKeyring (storage: SafeStorageLike, platform: NodeJS.Platform = process.platform): boolean {
  if (platform !== 'linux') return true
  const backend = storage.getSelectedStorageBackend?.()
  return backend !== undefined && !NO_REAL_KEYRING.has(backend)
}

/** What a private session stores its identity with: nothing that outlives it. `SeedStore` reads it as "no keyring is reachable",
 * so the seed is made fresh in memory, never written down, and `orivon.secrets.available()` is false. */
export const SESSION_ONLY_STORAGE: SafeStorageLike = {
  isAsyncEncryptionAvailable: async () => false,
  encryptStringAsync: async () => { throw new Error('a private session stores nothing') },
  decryptStringAsync: async () => { throw new Error('a private session stores nothing') },
  getSelectedStorageBackend: () => 'basic_text'
}

const FILE_VERSION = 1
const FILE_KEYS: ReadonlySet<string> = new Set(['version', 'ciphertext'])
const SEED_BYTES = 32
const HEX_SEED = /^[0-9a-f]{64}$/

export interface SeedResolution {
  readonly seed: Uint8Array
  /** False for a seed that exists only for this process's lifetime -- no
   * keyring was reachable, or the persisted file could not be read or
   * written. `orivon.secrets.available()` is built on exactly this flag. */
  readonly persistent: boolean
}

/**
 * The members of the file's JSON object whose keys this build does not write, exactly as the file has them, joined by commas. `text` is JSON that parsed as an object.
 * A scan of its own: this layer depends on the modules `README.md` lists, and the scan of the integrations stores is not among them.
 */
function otherMembers (text: string): string {
  const skipSpace = (from: number): number => {
    let at = from
    while (at < text.length && ' \t\n\r'.includes(text.charAt(at))) at += 1
    return at
  }
  const stringEnd = (from: number): number => {
    for (let at = from + 1; at < text.length; at += 1) {
      if (text.charAt(at) === '\\') at += 1
      else if (text.charAt(at) === '"') return at + 1
    }
    return text.length
  }
  const valueEnd = (from: number): number => {
    const first = text.charAt(from)
    if (first === '"') return stringEnd(from)
    if (first !== '{' && first !== '[') {
      let at = from
      while (at < text.length && !',]} \t\n\r'.includes(text.charAt(at))) at += 1
      return at
    }
    let depth = 0
    for (let at = from; at < text.length; at += 1) {
      const char = text.charAt(at)
      if (char === '"') at = stringEnd(at) - 1
      else if (char === '{' || char === '[') depth += 1
      else if (char === '}' || char === ']') {
        depth -= 1
        if (depth === 0) return at + 1
      }
    }
    return text.length
  }
  const others: string[] = []
  let at = skipSpace(skipSpace(0) + 1)
  while (text.charAt(at) === '"') {
    const keyEnd = stringEnd(at)
    const valueAt = skipSpace(skipSpace(keyEnd) + 1)
    const end = valueEnd(valueAt)
    if (!FILE_KEYS.has(JSON.parse(text.slice(at, keyEnd)) as string)) others.push(`${text.slice(at, keyEnd)}:${text.slice(valueAt, end)}`)
    at = skipSpace(end)
    if (text.charAt(at) === ',') at = skipSpace(at + 1)
  }
  return others.join(',')
}

function isHexSeed (value: unknown): value is string {
  return typeof value === 'string' && HEX_SEED.test(value)
}

function decodeCiphertext (value: unknown): Buffer | undefined {
  if (typeof value !== 'string') return undefined
  try {
    return Buffer.from(value, 'base64')
  } catch {
    return undefined
  }
}

/** What a read of a seed file gives. `reseal` is the keyring's ask for the seed to be sealed anew (`shouldReEncrypt`); `raw` is the text read. */
type SeedFileRead = { status: 'absent' } | { status: 'unreadable' } | { status: 'ok', seed: Uint8Array, raw: string, reseal: boolean }

/**
 * `'absent'`: nothing at `path` -- safe to generate a fresh seed AND
 * persist it. `'unreadable'`: something IS at `path`, but this could not
 * turn it into a seed (bad JSON, wrong version, a keyring that
 * refused to decrypt it, a malformed result) -- MUST NOT be treated the
 * same as absent, because the caller that only checks "did I get a seed
 * back" cannot otherwise tell a real gap from a file it must leave alone.
 * `'ok'`: a real seed, read successfully. This function writes nothing, so it is also what a store that only borrows a seed reads with.
 */
async function readSeedFile (path: string, storage: SafeStorageLike): Promise<SeedFileRead> {
  if (!existsSync(path)) return { status: 'absent' }

  let raw: string
  try {
    raw = readFileSync(path, 'utf8')
  } catch (error) {
    // An fs error's message names the file's path, and console lines reach the report: say only what failed.
    const code = (error as { code?: unknown }).code
    console.error(`[keyring] the seed file could not be read (${typeof code === 'string' ? code : 'unknown error'})`)
    return { status: 'unreadable' }
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    console.error('[keyring] the seed file is not valid JSON')
    return { status: 'unreadable' }
  }
  if (typeof parsed !== 'object' || parsed === null) return { status: 'unreadable' }
  const { version, ciphertext } = parsed as { version?: unknown, ciphertext?: unknown }
  if (version !== FILE_VERSION) return { status: 'unreadable' }
  const buffer = decodeCiphertext(ciphertext)
  if (buffer === undefined) return { status: 'unreadable' }

  let decrypted: { shouldReEncrypt: boolean, result: string }
  try {
    decrypted = await storage.decryptStringAsync(buffer)
  } catch (error) {
    console.error('[keyring] the seed could not be decrypted', error)
    return { status: 'unreadable' }
  }
  if (!isHexSeed(decrypted.result)) {
    console.error('[keyring] the decrypted seed is malformed')
    return { status: 'unreadable' }
  }
  return { status: 'ok', seed: Buffer.from(decrypted.result, 'hex'), raw, reseal: decrypted.shouldReEncrypt }
}

/**
 * Another profile's identity seed, borrowed: a private session opens what its integrations' principals sealed in the profile that opened it
 * with this, and seals nothing with it. READ-ONLY BY CONSTRUCTION: no method here writes, creates a directory, generates a seed or re-seals
 * one, so the file stays byte for byte as the profile left it (a keyring that asks for the seed to be sealed anew is not obeyed here), and a
 * file this cannot read gives `undefined`, never a seed of its own. Only a success is kept: a locked keyring that is asked again later may answer.
 */
export class LentSeed {
  readonly #path: string
  readonly #storage: SafeStorageLike
  #seed: Uint8Array | undefined
  #pending: Promise<SeedFileRead> | undefined

  constructor (path: string, storage: SafeStorageLike) {
    this.#path = path
    this.#storage = storage
  }

  async read (): Promise<Uint8Array | undefined> {
    if (this.#seed !== undefined) return this.#seed
    this.#pending ??= readSeedFile(this.#path, this.#storage).finally(() => { this.#pending = undefined })
    const found = await this.#pending
    if (found.status === 'ok') this.#seed = found.seed
    return this.#seed
  }
}

/**
 * One store per process, holding at most one seed for the lifetime of that
 * process: `resolve()` is memoized so every concurrent first caller shares
 * the same in-flight generation rather than each minting its own (a race
 * that would otherwise leave the LAST write on disk the one a later
 * restart silently adopts, even though every process this session derived
 * keys from whichever seed it individually generated first).
 *
 * NEVER OVERWRITES A FILE IT CANNOT MAKE SENSE OF. An unreadable, corrupt
 * or undecryptable file is left exactly as it is: this store falls back to
 * a session-only seed rather than risk destroying a real one a transient
 * fault (a locked keyring, a momentary disk error) only made LOOK broken.
 */
export class SeedStore {
  readonly #path: string
  readonly #safeStorage: SafeStorageLike
  readonly #platform: NodeJS.Platform
  #resolution: Promise<SeedResolution> | undefined

  constructor (path: string, safeStorage: SafeStorageLike, platform: NodeJS.Platform = process.platform) {
    this.#path = path
    this.#safeStorage = safeStorage
    this.#platform = platform
  }

  resolve (): Promise<SeedResolution> {
    this.#resolution ??= this.#resolveOnce()
    return this.#resolution
  }

  async #resolveOnce (): Promise<SeedResolution> {
    const existing = await this.#readExisting()
    // THE THREE-WAY SPLIT IS LOAD-BEARING, not the same as a plain
    // undefined check: 'absent' (nothing there yet) is the only case
    // allowed to reach `#generateAndPersist`, which WRITES to `#path`.
    // 'unreadable' (a file IS there, but this store could not make sense
    // of it) must never reach that write, or the "never overwrite" promise
    // in this class's own header is just a comment -- confirmed live, by
    // this file's own test suite, before this split existed.
    if (existing.status === 'ok') return { seed: existing.seed, persistent: true }
    if (existing.status === 'unreadable') {
      const seed = randomBytes(SEED_BYTES)
      console.error('[keyring] an existing seed file could not be used; using a seed for this session only, and the file is left untouched')
      return { seed, persistent: false }
    }
    return await this.#generateAndPersist()
  }

  async #keyringReachable (): Promise<boolean> {
    if (!await this.#safeStorage.isAsyncEncryptionAvailable()) return false
    return hasRealKeyring(this.#safeStorage, this.#platform)
  }

  /** Reached only for `existing.status === 'absent'` -- see `#resolveOnce`'s own doc on why that split matters. */
  async #generateAndPersist (): Promise<SeedResolution> {
    const seed = randomBytes(SEED_BYTES)
    if (!await this.#keyringReachable()) {
      console.error('[keyring] no OS keyring is reachable; using an identity seed for this session only')
      return { seed, persistent: false }
    }
    try {
      await this.#writeSeed(seed)
      return { seed, persistent: true }
    } catch (error) {
      console.error('[keyring] could not persist a new identity seed; using one for this session only', error)
      return { seed, persistent: false }
    }
  }

  /** `others` is the members of the file this build does not know, as it read them: a seal made anew writes them back where they were. */
  async #writeSeed (seed: Uint8Array, others = ''): Promise<void> {
    const ciphertext = await this.#safeStorage.encryptStringAsync(Buffer.from(seed).toString('hex'))
    // A fresh profile has no directory for the seed yet; without it the write fails and every start gets a new identity.
    mkdirSync(dirname(this.#path), { recursive: true, mode: 0o700 })
    writeFileAtomic(this.#path, `{"version":${String(FILE_VERSION)},"ciphertext":${JSON.stringify(ciphertext.toString('base64'))}${others === '' ? '' : `,${others}`}}`)
  }

  /** `readSeedFile`'s answer; a seed the keyring asks to have sealed anew is sealed anew here, which is the one write a read of the file can cause. */
  async #readExisting (): Promise<{ status: 'absent' } | { status: 'unreadable' } | { status: 'ok', seed: Uint8Array }> {
    const found = await readSeedFile(this.#path, this.#safeStorage)
    if (found.status !== 'ok') return found
    // Fire-and-forget: the seed already decrypted successfully above, so a
    // failed re-encrypt costs nothing this session, only a repeat of the
    // same rotation prompt next time.
    if (found.reseal) {
      this.#writeSeed(found.seed, otherMembers(found.raw))
        .catch((error: unknown) => { console.error('[keyring] could not re-encrypt the seed under the rotated key', error) })
    }
    return { status: 'ok', seed: found.seed }
  }
}
