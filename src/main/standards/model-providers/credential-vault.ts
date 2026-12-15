// The keys and tokens of the person's model connections. Each is encrypted by the system keyring (`SafeStorageLike`) and kept as ciphertext in
// one file beside the connections' list; where no real keyring is behind it, or in a private session, a secret lives in memory for this run and
// nothing is written. A secret is never in the registry, never in the connection's description and never handed to a renderer: it comes out
// of here to the provider that makes the request, and nowhere else. Removing a connection removes its secret.
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../../broker/adapters/atomic-write.js'
import { hasRealKeyring } from '../../keyring/seed-store.js'
import type { SafeStorageLike } from '../../keyring/seed-store.js'

/** The longest secret kept: a plan's record holds a signed access token and a refresh token, and a signed token alone can be several kilobytes. */
export const MAX_SECRET = 16_384
const FILE_VERSION = 1
const CONNECTION_ID = /^[a-z0-9][a-z0-9-]{0,63}$/

/**
 * What one read of a secret found: the secret; none kept; a read the system keyring did not answer just now (it is not up, or no real keyring is behind the storage in this run), which is asked again later;
 * or a secret that is kept and cannot be opened (a real keyring answers and cannot decrypt it, or the file that holds the secrets could not be read).
 */
export type CredentialRead =
  | { readonly state: 'ok', readonly secret: string }
  | { readonly state: 'none' }
  | { readonly state: 'refused' }
  | { readonly state: 'unreadable' }

export interface CredentialVault {
  /** Keeps `secret` for the connection `id`, replacing what was there. False when it could not be kept. */
  put (id: string, secret: string): Promise<boolean>
  /** The secret of `id`, or undefined when there is none or it cannot be read (`read` tells the cases apart). */
  get (id: string): Promise<string | undefined>
  /** What a read of `id` found. It returns the secret exactly when `get` does, and says why `get` returned none. */
  read (id: string): Promise<CredentialRead>
  /** Forgets the secret of `id`, in memory and on disk. Rejects when the file could not be updated, and the secret is then still kept. */
  remove (id: string): Promise<void>
  /** Whether a secret is kept for `id`. */
  has (id: string): boolean
  /** The id of every secret kept, in this run or on disk. */
  ids (): readonly string[]
  /** Whether secrets outlive this run: a real keyring is behind the storage and the file could be read. */
  persistent (): Promise<boolean>
}

export interface CredentialVaultOptions {
  readonly path: string
  readonly storage: SafeStorageLike
  readonly platform?: NodeJS.Platform
}

type FileRead = { readonly status: 'absent' } | { readonly status: 'unreadable' } | { readonly status: 'ok', readonly secrets: Map<string, string> }

function readFile (path: string): FileRead {
  if (!existsSync(path)) return { status: 'absent' }
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'))
    const secrets = (parsed as { secrets?: unknown } | null)?.secrets
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== FILE_VERSION || typeof secrets !== 'object' || secrets === null || Array.isArray(secrets)) return { status: 'unreadable' }
    const kept = new Map<string, string>()
    for (const [id, value] of Object.entries(secrets)) if (CONNECTION_ID.test(id) && typeof value === 'string') kept.set(id, value)
    return { status: 'ok', secrets: kept }
  } catch {
    return { status: 'unreadable' }
  }
}

/**
 * NEVER WRITES OVER A FILE IT CANNOT MAKE SENSE OF: a file that does not parse leaves the vault in memory for this run, so a fault that only
 * made the file look broken cannot destroy real keys. Without a real keyring behind the storage nothing is written, since the cipher would be
 * stored beside the key.
 */
export function createCredentialVault (options: CredentialVaultOptions): CredentialVault {
  const { path, storage } = options
  const loaded = readFile(path)
  if (loaded.status === 'unreadable') console.error('[models] the credentials file could not be read; keys are kept for this run only and the file is left alone')
  /** What is on disk: id to base64 ciphertext. */
  const sealed = loaded.status === 'ok' ? loaded.secrets : new Map<string, string>()
  /** What is kept for this run only. */
  const session = new Map<string, string>()
  let writing: Promise<unknown> = Promise.resolve()

  const canPersist = async (): Promise<boolean> => loaded.status !== 'unreadable' && hasRealKeyring(storage, options.platform) && await storage.isAsyncEncryptionAvailable()

  /**
   * Whether a real keyring answers now, as `canPersist` asks it: a decryption that fails while none does (a run without the keyring that sealed the record, or one that is not up) is a read to ask again,
   * not a secret that cannot be opened.
   */
  async function keyringAnswers (): Promise<boolean> {
    try {
      return hasRealKeyring(storage, options.platform) && await storage.isAsyncEncryptionAvailable()
    } catch {
      return false
    }
  }

  async function read (id: string): Promise<CredentialRead> {
    const memory = session.get(id)
    if (memory !== undefined) return { state: 'ok', secret: memory }
    const cipher = sealed.get(id)
    if (cipher === undefined) return { state: loaded.status === 'unreadable' ? 'unreadable' : 'none' }
    try {
      return { state: 'ok', secret: (await storage.decryptStringAsync(Buffer.from(cipher, 'base64'))).result }
    } catch {
      console.error('[models] the system keyring could not decrypt a stored key')
      return { state: await keyringAnswers() ? 'unreadable' : 'refused' }
    }
  }

  /** Writes the whole file after the writes before it, so two changes land in the order they were made. */
  async function save (): Promise<void> {
    const next = writing.then(() => {
      mkdirSync(dirname(path), { recursive: true })
      writeFileAtomic(path, JSON.stringify({ version: FILE_VERSION, secrets: Object.fromEntries(sealed) }), 0o600)
    })
    writing = next.catch(() => undefined)
    await next
  }

  return {
    async put (id, secret) {
      if (!CONNECTION_ID.test(id) || secret === '' || secret.length > MAX_SECRET) return false
      if (!(await canPersist())) {
        session.set(id, secret)
        return true
      }
      try {
        const cipher = (await storage.encryptStringAsync(secret)).toString('base64')
        const before = sealed.get(id)
        sealed.set(id, cipher)
        try {
          await save()
        } catch (error) {
          if (before === undefined) sealed.delete(id)
          else sealed.set(id, before)
          throw error
        }
        session.delete(id)
        return true
      } catch {
        console.error('[models] a key could not be stored with the system keyring')
        return false
      }
    },
    read,
    async get (id) {
      const found = await read(id)
      return found.state === 'ok' ? found.secret : undefined
    },
    async remove (id) {
      session.delete(id)
      const before = sealed.get(id)
      if (before === undefined) return
      sealed.delete(id)
      try {
        await save()
      } catch (error) {
        sealed.set(id, before)
        console.error('[models] the credentials file could not be updated after a key was removed')
        throw error
      }
    },
    has: (id) => session.has(id) || sealed.has(id),
    ids: () => [...new Set([...sealed.keys(), ...session.keys()])],
    persistent: async () => await canPersist()
  }
}
