// Where the plan's records are kept: the refresh and access tokens of each connection, and the host key. Each is sealed by `orivon.secrets`
// (a key the system keyring protects, for this origin alone) and only the ciphertext reaches the page's storage. Where nothing can be sealed, a
// record lives in memory for this run and nothing is written.
import type { OrivonSecrets } from '../../../contracts/index.js'
import { fromB64url, b64url, utf8 } from './plan-encoding.js'

/** What the sign-in needs of a store of secrets. */
export interface PlanVault {
  /** The record kept for `id`, or undefined when there is none or it cannot be opened. */
  get (id: string): Promise<string | undefined>
  /** Keeps `secret` for `id` in place of what was there. False when it could not be kept. */
  put (id: string, secret: string): Promise<boolean>
  /** Forgets the record of `id`, in memory and in storage. */
  remove (id: string): Promise<void>
}

/** Where the ciphertext is kept between runs, by id. */
export interface CipherStorage {
  get (id: string): Promise<string | undefined>
  set (id: string, ciphertext: string): Promise<void>
  delete (id: string): Promise<void>
}

export function createPlanVault (secrets: Pick<OrivonSecrets, 'available' | 'encrypt' | 'decrypt'>, storage: CipherStorage): PlanVault {
  /** What is kept for this run only. */
  const session = new Map<string, string>()
  return {
    async get (id) {
      const memory = session.get(id)
      if (memory !== undefined) return memory
      try {
        const cipher = await storage.get(id)
        return cipher === undefined ? undefined : new TextDecoder().decode(await secrets.decrypt(fromB64url(cipher)))
      } catch {
        console.error('[models] a stored ChatGPT sign-in could not be opened')
        return undefined
      }
    },
    async put (id, secret) {
      try {
        if (!await secrets.available()) {
          session.set(id, secret)
          return true
        }
        await storage.set(id, b64url(await secrets.encrypt(utf8(secret))))
        session.delete(id)
        return true
      } catch {
        return false
      }
    },
    async remove (id) {
      session.delete(id)
      await storage.delete(id)
    }
  }
}
