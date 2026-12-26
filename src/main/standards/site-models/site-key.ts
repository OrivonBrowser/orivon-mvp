// The key the ids of unknown models are made from, so that two sites cannot match their lists by them: 32 random bytes, kept in the credential vault
// beside the keys of the connections and read the same way. A Delete of a site, and a clear of site data, end the ids it was given.
import { createHash, createHmac, randomBytes } from 'node:crypto'
import type { CredentialVault } from '../../keyring/credential-vault.js'

/** The vault entry of the key. A connection's id never has this form. */
export const SITE_KEY_ID = 'site-model-ids'
const HEX_KEY = /^[0-9a-f]{64}$/

/** The vault entry of how often each site's ids were ended, by a digest of the site. */
const ENDED_ID = 'site-model-ids-ended'
const ALL = '*'

export interface SiteKey {
  /** The key of `site`'s ids: the key itself until the site's ids were ended. */
  get (site?: string): Promise<Uint8Array>
  /** Ends the ids `site` was given. */
  forget (site: string): Promise<void>
  /** Ends the ids every site was given, but those of `spared`, whose data is kept. */
  forgetAll (spared?: readonly string[]): Promise<void>
}

let current: SiteKey | undefined

/** Names the key a Delete and a clear end the ids of; `install-standards.ts` does, when the browser has one. */
export function useSiteKey (key: SiteKey): void { current = key }

export async function forgetSiteModelIds (site: string): Promise<void> { await current?.forget(site) }
export async function forgetAllSiteModelIds (spared?: readonly string[]): Promise<void> { await current?.forgetAll(spared) }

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
  async function master (): Promise<Uint8Array> {
    pending ??= make().catch((error: unknown) => {
      pending = undefined
      throw error
    })
    return await pending
  }
  // How often the ids were ended: for every site under `ALL`, and more or less than that under a digest of one site.
  async function ended (): Promise<Record<string, number>> {
    try {
      const kept: unknown = JSON.parse(await vault.get(ENDED_ID) ?? '{}')
      return typeof kept === 'object' && kept !== null ? kept as Record<string, number> : {}
    } catch {
      return {}
    }
  }
  const digest = (site: string): string => createHash('sha256').update(site).digest('hex')
  const keep = async (counts: Record<string, number>): Promise<void> => { await vault.put(ENDED_ID, JSON.stringify(counts)) }
  return {
    get: async (site) => {
      const key = await master()
      if (site === undefined) return key
      const counts = await ended()
      const count = (counts[ALL] ?? 0) + (counts[digest(site)] ?? 0)
      return count === 0 ? key : createHmac('sha256', key).update(`${site}\n${String(count)}`).digest()
    },
    forget: async (site) => {
      const counts = await ended()
      const id = digest(site)
      await keep({ ...counts, [id]: (counts[id] ?? 0) + 1 })
    },
    forgetAll: async (spared = []) => {
      const counts = await ended()
      counts[ALL] = (counts[ALL] ?? 0) + 1
      for (const id of new Set(spared.map(digest))) counts[id] = (counts[id] ?? 0) - 1
      await keep(counts)
    }
  }
}
