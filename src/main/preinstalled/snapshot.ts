// A pre-installed site's files, checked against what the build vouches for: the files are read from the packet store (`./store.ts`) and kept in the
// browser for `filesFetch` to serve to the loader as the site would serve them (`../shipped-bundle/files-fetch.ts`).
import { DDOC_PATH } from '../../loader/ddoc-declaration.js'
import { installAddress } from '../integrations/install-entry-points.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import type { PreinstalledSite } from './sites.js'

/** The origin a listed site is added from, or why its address is none. */
export function originOf (site: Pick<PreinstalledSite, 'address'>): string {
  const parsed = installAddress(site.address)
  if (!parsed.ok) throw new Error(`${site.address} is not the address of a site`)
  return parsed.address.replace(/\/$/, '')
}

/**
 * The files of `site` the browser serves, by canonical path: the files its manifest lists, which the bundle hash covers, and the site's hash tree when it
 * published one. Throws, naming the folder and the first thing wrong, unless `files` are the files `site` records and every listed id is declared in
 * them. Run by the build and again before an install, so a file of the packet store that changed since the build hashed it is never served.
 */
export async function checkSnapshot (site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): Promise<ReadonlyMap<string, Uint8Array>> {
  const read = await listedFiles(originOf(site), files)
  if (!read.ok) throw new Error(`${site.folder}: ${read.reason}`)
  const declared = new Set((read.manifest.integrations ?? []).map((declaration) => declaration.id))
  if (site.ids.length === 0) throw new Error(`${site.folder}: no integration is listed to add`)
  const missing = site.ids.find((id) => !declared.has(id))
  if (missing !== undefined) throw new Error(`${site.folder}: the manifest declares no integration ${missing}`)
  if (read.bundleHash !== site.bundleHash) throw new Error(`${site.folder}: the files hash to ${read.bundleHash}, not the ${site.bundleHash} the list records`)
  const ddoc = files.get(DDOC_PATH)
  return new Map([...read.listed, ...(ddoc === undefined ? [] : [[DDOC_PATH, ddoc] as const])])
}
