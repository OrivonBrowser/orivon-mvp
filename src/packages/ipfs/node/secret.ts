// The secret that seals the node's IPNS keys when it publishes. The page seals a random one with the person's `secrets` (the system's keyring through the browser)
// and keeps the ciphertext in its own storage, so a later start opens the same keys; with no keyring the secret lives for this run and the node keeps its keys in
// memory, as `kept: false` says to the node's arguments (`../../../protocols/ipfs-node/config.ts`).

import type { NodeSecret } from '../../../protocols/local-node/protocol.js'
import { KEY_SECRET } from '../../../protocols/ipfs-node/config.js'

/** `orivon.secrets`, as far as this uses it. */
export interface SecretsApi {
  readonly available: () => Promise<boolean>
  readonly encrypt: (plaintext: Uint8Array) => Promise<Uint8Array>
  readonly decrypt: (ciphertext: Uint8Array) => Promise<Uint8Array>
}

/** Where the ciphertext is kept between starts: base64 text. */
export interface CipherStore {
  readonly get: () => string | null
  readonly set: (value: string) => void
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
    const sealed = store.get()
    if (sealed !== null) {
      const value = toHex(await secrets.decrypt(fromBase64(sealed)))
      return KEY_SECRET.test(value) ? { value, kept: true } : forThisRun()
    }
    const fresh = random(SECRET_BYTES)
    store.set(toBase64(await secrets.encrypt(fresh)))
    return { value: toHex(fresh), kept: true }
  } catch {
    return forThisRun()
  }
}
