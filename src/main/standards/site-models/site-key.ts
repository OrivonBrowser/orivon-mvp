// The key the ids of unknown models are made from, so that two sites cannot match their lists by them: 32 random bytes, kept in the credential vault
// beside the keys of the connections and read the same way.
import { randomBytes } from 'node:crypto'
import type { CredentialVault } from '../model-providers/credential-vault.js'

/** The vault entry of the key. A connection's id never has this form. */
export const SITE_KEY_ID = 'site-model-ids'
const HEX_KEY = /^[0-9a-f]{64}$/

export interface SiteKey {
  get (): Promise<Uint8Array>
}

export function createSiteKey (vault: CredentialVault): SiteKey {
  let pending: Promise<Uint8Array> | undefined
  async function make (): Promise<Uint8Array> {
    const kept = await vault.get(SITE_KEY_ID)
    if (kept !== undefined && HEX_KEY.test(kept)) return Buffer.from(kept, 'hex')
    const fresh = randomBytes(32)
    // A vault that cannot keep it still gives this run one key; the next run makes another, and the ids a site saved stop matching.
    await vault.put(SITE_KEY_ID, fresh.toString('hex')).catch(() => false)
    return fresh
  }
  return {
    get: async () => {
      pending ??= make().catch((error: unknown) => {
        pending = undefined
        throw error
      })
      return await pending
    }
  }
}
