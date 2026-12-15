// The secrets the publisher keeps for the sites it serves (a feed's key, the count of a site's writes, the token of the node the person named), sealed by the package's `secrets` and kept as ciphertext in the
// page's own storage. It has the surface the publisher's records were written against (`get`, `put`, `has`, `remove`, `ids`, `persistent`), so those files change only in where they take it from. With no
// keyring (or in a private session, which seals nothing) a secret lives for this run only: `put` answers true, `persistent` says false, and nothing is written to the storage. While the browser will not say
// whether a keyring seals, `put` answers false and `persistent` false, and the question is asked again at the next call: `persistent` is the vault's only answer about sealing then, and false is the side that never
// promises a secret outlives the run, so a key read from the sealed store in that moment is told as one that does not last until the next call says what is true. Plain TypeScript for a Chromium page; no Electron and no Node.
import type { PageStore } from '../integration/page-store.js'
import type { SecretsApi } from '../node/secret.js'

/** The prefix of every path this vault writes in the page's store, so it shares the store with the node's files without reading them. */
export const VAULT_PATH_PREFIX = 'vault/'

/** Ids are hashes the records make, so no id names a site, a label or a node: the only text an id may hold. */
const ID = /^[A-Za-z0-9._-]{1,128}$/

/**
 * What one read of the vault found: the secret; none kept; a read the browser or the store did not answer (refused for asking too much at once, timed out, failed), which is asked again once it has gone quiet;
 * or a secret that is kept and cannot be opened. That is every one of: the browser says the bytes are not its own (`invalid`), what it opened is no text, the store no longer holds the ciphertext of an id it
 * lists, and the page has no `secrets` to open what is kept.
 */
export type VaultRead =
  | { readonly state: 'ok', readonly secret: string }
  | { readonly state: 'none' }
  | { readonly state: 'refused' }
  | { readonly state: 'unreadable' }

export interface PageVault {
  /** Keeps `secret` for `id`, replacing what was there. False when it could not be kept as asked, which includes a keyring the browser would not be asked about just now: the secret is then not held at all. */
  put: (id: string, secret: string) => Promise<boolean>
  /** The secret of `id`, or undefined when there is none or it cannot be opened (`read` tells the cases apart). */
  get: (id: string) => Promise<string | undefined>
  /** What a read of `id` found. `unreadable` is a decryption the browser answers `invalid`, a plain text that is not text, a ciphertext the store no longer holds for a listed id, and a kept record with no `secrets` to open it: any other failure to read is `refused`, since the record is then not known to be the trouble. */
  read: (id: string) => Promise<VaultRead>
  /** Forgets the secret of `id`. Rejects when the store could not be updated, and the secret is then still kept. */
  remove: (id: string) => Promise<void>
  /** Whether a secret is kept for `id`, as far as the vault has read the store (`ready`). */
  has: (id: string) => boolean
  /** The id of every secret kept, in this run or in the store. */
  ids: () => readonly string[]
  /** Whether secrets outlive this run: a keyring seals them and the store holds the ciphertext. False while the browser will not say whether a keyring seals, whatever a read just found: the question is asked again at the next call. */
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
  /**
   * Whether a keyring seals, as the browser answered; `refused` while it would not answer. An answer is kept for the run, a refusal never: the question is asked again at the next call, so one refusal
   * (the browser's budget of calls) does not decide for every later secret.
   */
  const canSeal = async (): Promise<boolean | 'refused'> => {
    if (session || secrets === undefined) return false
    let asking: Promise<boolean> | undefined
    try {
      asking = sealing ?? secrets.available()
      sealing = asking
      return await asking
    } catch {
      if (asking !== undefined && sealing === asking) sealing = undefined
      return 'refused'
    }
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
    let ciphertext: Uint8Array | undefined
    try {
      ciphertext = await store.get(pathOf(id))
    } catch {
      return { state: 'refused' }
    }
    if (ciphertext === undefined) return { state: 'unreadable' }
    let opened: Uint8Array
    try {
      opened = await secrets.decrypt(ciphertext)
    } catch (error) {
      // Only the browser's `invalid` says the bytes are not its own; a limit, a timeout, a lost call or a locked keyring says nothing of the record.
      return { state: (error as { code?: unknown } | null)?.code === 'invalid' ? 'unreadable' : 'refused' }
    }
    try {
      return { state: 'ok', secret: decoder.decode(opened) }
    } catch {
      return { state: 'unreadable' }
    }
  }
  return {
    ready,
    read,
    has: (id) => inMemory.has(id) || sealed.has(id),
    ids: () => [...new Set([...inMemory.keys(), ...sealed])],
    persistent: async () => await canSeal() === true,
    put: async (id, secret) => {
      if (!ID.test(id)) return false
      const seals = await canSeal()
      // A keyring the browser would not be asked about just now may seal: a secret kept for this run only here would be lost at the next start without the caller knowing, so it is not kept, and the caller asks again.
      if (seals === 'refused') return false
      if (!seals || secrets === undefined) {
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
