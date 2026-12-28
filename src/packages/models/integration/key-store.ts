// The keys of the connections, each sealed with the integration's own secret and kept as ciphertext in its page's storage. A sealed key is opened for each use and held nowhere. Where nothing can be
// sealed (a private window, a profile whose identity lives for the run) a key is held in memory for this run.
import type { OrivonSecrets } from '../../../contracts/index.js'
import type { KeptText } from './storage.js'

export interface KeyStore {
  get: (id: string) => Promise<string | undefined>
  /** False when it could not be kept. */
  put: (id: string, key: string) => Promise<boolean>
  remove: (id: string) => void
  has: (id: string) => boolean
  /** Whether a key outlives this run. */
  persistent: () => Promise<boolean>
}

/** The name the sealed key of connection `id` is kept under. */
export const keyName = (id: string): string => `key:${id}`
const toBase64 = (bytes: Uint8Array): string => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text) }
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (character) => character.charCodeAt(0))

export function createKeyStore ({ secrets, kept }: { readonly secrets: OrivonSecrets, readonly kept: KeptText }): KeyStore {
  const unsealed = new Map<string, string>()
  const persistent = async (): Promise<boolean> => await secrets.available().catch(() => false)
  return {
    persistent,
    has: (id) => unsealed.has(id) || kept.get(keyName(id)) !== null,
    async get (id) {
      const held = unsealed.get(id)
      if (held !== undefined) return held
      const sealed = kept.get(keyName(id))
      if (sealed === null) return undefined
      try {
        return new TextDecoder().decode(await secrets.decrypt(fromBase64(sealed)))
      } catch {
        return undefined
      }
    },
    async put (id, key) {
      try {
        if (await persistent()) {
          kept.set(keyName(id), toBase64(await secrets.encrypt(new TextEncoder().encode(key))))
          unsealed.delete(id)
        } else {
          kept.remove(keyName(id))
          unsealed.set(id, key)
        }
        return true
      } catch {
        return false
      }
    },
    remove (id) {
      unsealed.delete(id)
      kept.remove(keyName(id))
    }
  }
}
