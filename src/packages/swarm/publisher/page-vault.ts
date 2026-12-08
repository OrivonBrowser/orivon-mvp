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

export interface PageVault {
  /** Keeps `secret` for `id`, replacing what was there. False when it could not be kept as asked: the secret is then not held at all. */
  put: (id: string, secret: string) => Promise<boolean>
  /** The secret of `id`, or undefined when there is none or it cannot be opened. */
  get: (id: string) => Promise<string | undefined>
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
  return {
    ready,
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
      const held = inMemory.get(id)
      if (held !== undefined) return held
      if (!sealed.has(id) || secrets === undefined) return undefined
      try {
        const ciphertext = await store.get(pathOf(id))
        return ciphertext === undefined ? undefined : decoder.decode(await secrets.decrypt(ciphertext))
      } catch {
        return undefined
      }
    },
    remove: async (id) => {
      inMemory.delete(id)
      if (!sealed.has(id)) return
      await store.delete(pathOf(id))
      sealed.delete(id)
    }
  }
}
