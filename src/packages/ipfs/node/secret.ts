// The secret that seals the node's IPNS keys, for every start that keeps keys. The page seals a random one with the person's `secrets` (the system's keyring through the browser)
// and keeps the ciphertext in its own storage, so a later start opens the same keys; with no keyring the secret lives for this run and the node keeps its keys in
// memory, as `kept: false` says to the node's arguments (`config.ts`).

import type { LocalNodeConfig, NodeSecret } from '../../../protocols/local-node/protocol.js'
import { KEY_SECRET, keyedStartOf } from './config.js'
import type { DurableList } from './durable-list.js'
import { KEY_SECRET_NAME } from './import-offered.js'

/** `orivon.secrets`, as far as this uses it. */
export interface SecretsApi {
  readonly available: () => Promise<boolean>
  readonly encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  readonly decrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
}

/** Where the ciphertext is kept between starts: base64 text. `set` resolves once it is committed. */
export interface CipherStore {
  readonly get: () => Promise<string | null> | string | null
  readonly set: (value: string) => Promise<void> | void
}

/**
 * The ciphertext in the page's strict storage (`durable-list.ts`), since the node seals its keys under it at once and `localStorage` commits later. One in `localStorage`
 * under `KEY_SECRET_NAME` (where a move of an earlier node writes it, `import-offered.ts`) is read first.
 */
export function sealedSecretStore (list: DurableList, page: Pick<Storage, 'getItem'>): CipherStore {
  return {
    get: async () => page.getItem(KEY_SECRET_NAME) ?? (await list.read())[0] ?? null,
    set: async (value) => { await list.write([value]) }
  }
}

const SECRET_BYTES = 32

const toHex = (bytes: Uint8Array): string => [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
const toBase64 = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (character) => character.charCodeAt(0))

/**
 * The secret for this start. Kept when the keyring seals it: the first start makes and seals one, later starts open it. A keyring that is not there, or a ciphertext it
 * cannot open, gives a secret for this run only, so the node still starts and a file of sealed keys it cannot open stays as it is.
 */
export async function keySecretOf (secrets: SecretsApi | undefined, store: CipherStore, random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): Promise<NodeSecret> {
  const forThisRun = (): NodeSecret => ({ value: toHex(random(SECRET_BYTES)), kept: false })
  try {
    if (secrets === undefined || !(await secrets.available())) return forThisRun()
    const sealed = await store.get()
    if (sealed !== null) {
      const value = toHex(await secrets.decrypt(fromBase64(sealed)))
      return KEY_SECRET.test(value) ? { value, kept: true } : forThisRun()
    }
    const fresh = random(SECRET_BYTES)
    await store.set(toBase64(await secrets.encrypt(fresh)))
    return { value: toHex(fresh), kept: true }
  } catch {
    return forThisRun()
  }
}

/**
 * The secret for a start with these options: a start that keeps keys has keys to seal, which is every start of a build that seals them, publishing or not (the key routes answer
 * before the person's first yes), so the keyring is asked for no other: not for a build that keeps no sealed keys, and not while the person has switched announcing off. The same
 * function decides it as decides the node's key argument (`keyedStartOf`), so the two cannot disagree.
 */
export async function startSecretOf (options: LocalNodeConfig['options'], secrets: SecretsApi | undefined, store: CipherStore): Promise<NodeSecret | undefined> {
  return keyedStartOf(options) ? await keySecretOf(secrets, store) : undefined
}
