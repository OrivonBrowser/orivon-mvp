// A pre-installed site made from the files the integrations rig serves, so a test can add the same files from a snapshot and from the network.
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../../broker/policy/canonical-path.js'
import { MANIFEST_URL, ORIGIN } from '../../../loader/tests/test-helpers.js'
import type { Publisher } from '../../../integrations/publisher.js'
import { ORIGIN as RIG_ORIGIN } from '../../integrations/tests/install-rig.js'
import type { Rig } from '../../integrations/tests/install-rig.js'
import type { ListedSite } from '../listed.js'
import { checkSnapshot } from '../snapshot.js'
import type { PreinstalledSite } from '../sites.js'

export const SITE_ADDRESS = new URL(RIG_ORIGIN).host
export const PUBLISHER: Publisher = { kind: 'fixed' }

/** What `made` serves now, by canonical path. */
export function filesServedBy (made: Rig): Map<string, Uint8Array> {
  const files = new Map<string, Uint8Array>()
  for (const [url, route] of Object.entries(made.routes)) {
    if (route.status !== undefined && route.status >= 400) continue
    files.set(url === MANIFEST_URL ? MANIFEST_PATH : url.slice(ORIGIN.length), route.body)
  }
  return files
}

/** The site the rig serves, listed as the build would list it, reading the files the rig serves. `over` replaces a field of the list's entry. */
export async function listedFrom (made: Rig, ids: readonly string[], over: Partial<PreinstalledSite> = {}): Promise<ListedSite> {
  const files = filesServedBy(made)
  const listedFiles = [...files].filter(([path]) => path !== '/.well-known/orivon-ddoc.json')
  const tree = await bundleTree(listedFiles.map(([path, content]) => ({ path, content })))
  const site: PreinstalledSite = { address: SITE_ADDRESS, folder: 'fixture', ids, bundleHash: tree.root, publisher: PUBLISHER, ...over }
  await checkSnapshot(site, files)
  return { site, read: async () => files }
}
