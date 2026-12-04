// The folder `orivon.fs` confines an integration to, deleted when the integration is removed so that a reinstall of the same declaration finds none of it.
import { rm } from 'node:fs/promises'
import { appDataRoot } from '../../broker/grants/origin-hash.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import type { Principal } from '../../broker/policy/principal.js'

/**
 * Deletes the files folder of an integration's principal. The folder is named by the hash of the whole principal (`appDataRoot`), so the site
 * that offers the integration and every other declaration of that site hold folders of their own, which this never reaches. A folder that is not
 * there is deleted. Rejects when the folder could not be deleted, and for a string that is no integration's principal, so that nothing else can
 * name a folder through here.
 */
export async function forgetPrincipalFiles (userData: string, principal: Principal): Promise<void> {
  if (parsePrincipal(principal)?.kind !== 'integration') throw new Error('only an integration has a folder of its own to forget')
  await rm(appDataRoot(userData, principal), { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
}
