// The secrets the publisher keeps for the sites it serves (a feed's key, the count of a site's writes, the token of the node the person named), sealed by the package's `secrets` and kept as ciphertext in the
// page's own storage. It has the surface the publisher's records were written against (`get`, `put`, `has`, `remove`, `ids`, `persistent`), so those files change only in where they take it from. With no
// keyring (or in a private session, which seals nothing) a secret lives for this run only: `put` answers true, `persistent` says false, and nothing is written to the storage. Plain TypeScript for a
// Chromium page; no Electron and no Node.
import type { PageStore } from '../integration/page-store.js'
import type { SecretsApi } from '../node/secret.js'

/** The prefix of every path this vault writes in the page's store, so it shares the store with the node's files without reading them. */
export const VAULT_PATH_PREFIX = 'vault/'

/** Ids are hashes the records make, so no id names a site, a label or a node: the only text an id may hold. */
const ID = /^[A-Za-z0-9._-]{1,128}$/

/** What one read of the vault found: the secret; none kept; a read the browser refused, which is asked again once it has gone quiet; or a secret that is kept and cannot be opened. */
export type VaultRead =
  | { readonly state: 'ok', readonly secret: string }
  | { readonly state: 'none' }
  | { readonly state: 'refused' }
  | { readonly state: 'unreadable' }

export interface PageVault {
  /** Keeps `secret` for `id`, replacing what was there. False when it could not be kept as asked: the secret is then not held at all. */
  put: (id: string, secret: string) => Promise<boolean>
  /** The secret of `id`, or undefined when there is none or it cannot be opened (`read` tells the cases apart). */
  get: (id: string) => Promise<string | undefined>
  /** What a read of `id` found. A decryption the browser answered `limit` (it was asked for too much at once) is `refused`, never `unreadable`: the record is not the trouble. */
  read: (id: string) => Promise<VaultRead>
  /** Forgets the secret of `id`. Rejects when the store could not be updated, and the secret is then still kept. */
  remove: (id: string) => Promise<void>
  /** Whether a secret is kept for `id`, as far as the vault has read the store (`ready`). */
  has: (id: string) => boolean
  /** The id of every secret kept, in this run or in the store. */
  ids: () => readonly string[]
  /** Whether secrets outlive this run: a keyring seals them and the store holds the ciphertext. */
  persistent: () => Promise<boolean>
  /** Reads which ids the store holds; the vault answers `has` and `ids` only once it resolved. */
  ready: () => Promise<void>
}

/** A vault as the feed records read it: through `read` where the vault tells a refused read from an unreadable record, else through `get` and `has`, where a secret that is kept and does not come back is unreadable. */
export type ReadableVault = Pick<PageVault, 'get' | 'has'> & Partial<Pick<PageVault, 'read'>>

export async function readOf (vault: ReadableVault, id: string): Promise<VaultRead> {
  if (vault.read !== undefined) return await vault.read(id)
  const had = vault.has(id)
  const secret = await vault.get(id)
  return secret !== undefined ? { state: 'ok', secret } : { state: had ? 'unreadable' : 'none' }
}

export interface PageVaultOptions {
  readonly store: PageStore
  /** `orivon.secrets`; none, or one that cannot seal, makes a vault for this run alone. */
  readonly secrets: SecretsApi | undefined
  /** A private session seals nothing: the vault then never touches the store. */
  readonly session?: boolean
  /** Keeps the paths of two vaults in one store apart; the default is the prefix of this file. */
  readonly prefix?: string
}

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

export function createPageVault ({ store, secrets, session = false, prefix = VAULT_PATH_PREFIX }: PageVaultOptions): PageVault {
  /** Secrets held for this run only: every secret when nothing seals, and one written while the keyring was away. */
  const inMemory = new Map<string, string>()
  /** The ids whose ciphertext the store holds. */
  const sealed = new Set<string>()
  const pathOf = (id: string): string => `${prefix}${id}`
  let sealing: Promise<boolean> | undefined
  const canSeal = async (): Promise<boolean> => {
    if (session || secrets === undefined) return false
    sealing ??= secrets.available().catch(() => false)
    return await sealing
  }
  let loaded: Promise<void> | undefined
  const ready = async (): Promise<void> => {
    loaded ??= store.keys().then((paths) => { for (const path of paths) if (path.startsWith(prefix) && ID.test(path.slice(prefix.length))) sealed.add(path.slice(prefix.length)) })
    await loaded
  }
  const read = async (id: string): Promise<VaultRead> => {
    const held = inMemory.get(id)
    if (held !== undefined) return { state: 'ok', secret: held }
    if (!sealed.has(id)) return { state: 'none' }
    if (secrets === undefined) return { state: 'unreadable' }
    try {
      const ciphertext = await store.get(pathOf(id))
      return ciphertext === undefined ? { state: 'unreadable' } : { state: 'ok', secret: decoder.decode(await secrets.decrypt(ciphertext)) }
    } catch (error) {
      return { state: (error as { code?: unknown } | null)?.code === 'limit' ? 'refused' : 'unreadable' }
    }
  }
  return {
    ready,
    read,
    has: (id) => inMemory.has(id) || sealed.has(id),
    ids: () => [...new Set([...inMemory.keys(), ...sealed])],
    persistent: async () => await canSeal(),
    put: async (id, secret) => {
      if (!ID.test(id)) return false
      if (!await canSeal() || secrets === undefined) {
        inMemory.set(id, secret)
        return true
      }
      try {
        await store.put(pathOf(id), await secrets.encrypt(encoder.encode(secret)))
      } catch {
        return false
      }
      sealed.add(id)
      inMemory.delete(id)
      return true
    },
    get: async (id) => {
      const found = await read(id)
      return found.state === 'ok' ? found.secret : undefined
    },
    remove: async (id) => {
      inMemory.delete(id)
      if (!sealed.has(id)) return
      await store.delete(pathOf(id))
      sealed.delete(id)
    }
  }
}
