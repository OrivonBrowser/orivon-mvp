// The files of the sites this build pre-installs, made for the browser to carry: each listed site's folder under resources/preinstalled-sites/
// is read as the site published it, checked against the hash and the ids the list records (src/main/preinstalled/snapshot.ts), and reduced to the
// files the install reads. electron.vite.config.ts embeds the result in the main build; a build whose files differ from the list fails.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { PREINSTALLED_SITES } from '../../../src/main/preinstalled/sites.js'
import type { PreinstalledSite } from '../../../src/main/preinstalled/sites.js'
import { assembleSnapshot, originOf } from '../../../src/main/preinstalled/snapshot.js'
import type { EmbeddedSnapshot } from '../../../src/main/preinstalled/snapshot.js'
import { SHIPPED_INTEGRATIONS_DIR, shippedRecord } from './embed-bundle-plugin.js'

/** Where the snapshots are vendored, relative to the repository root. */
export const PREINSTALLED_SITES_DIR = 'resources/preinstalled-sites'

/** What the carrying file is built from, relative to the repository root: the list and the folder of files. */
export const PREINSTALLED_SITES_SOURCES = ['src/main/preinstalled/sites.ts', PREINSTALLED_SITES_DIR]

function filesUnder (folder: string): string[] {
  return readdirSync(folder).flatMap((name) => {
    const path = join(folder, name)
    return statSync(path).isDirectory() ? filesUnder(path) : [path]
  })
}

/** The files of `site`'s folder by canonical path (a leading slash, forward slashes). */
export function folderFiles (root: string, site: PreinstalledSite): ReadonlyMap<string, Uint8Array> {
  const folder = join(root, PREINSTALLED_SITES_DIR, site.folder)
  return new Map(filesUnder(folder).map((path) => [`/${relative(folder, path).split(sep).join('/')}`, new Uint8Array(readFileSync(path))]))
}

/** One snapshot for each listed site; none for an empty list. Throws, which fails the build, for a folder that is not what the list records. */
export async function preinstalledSnapshots (root: string, sites: readonly PreinstalledSite[] = PREINSTALLED_SITES): Promise<EmbeddedSnapshot[]> {
  return await Promise.all(sites.map(async (site) => await assembleSnapshot(site, folderFiles(root, site))))
}

/** For each integration a listed site adds, the id a provider is asked about it under, written beside the build as a shipped integration's is. */
export function preinstalledRecords (sites: readonly PreinstalledSite[] = PREINSTALLED_SITES): readonly { readonly fileName: string, readonly source: string }[] {
  return sites.flatMap((site) => site.ids.map((id) => {
    const name = `preinstalled-${site.folder}-${id}`
    return { fileName: `${SHIPPED_INTEGRATIONS_DIR}/${name}.json`, source: `${JSON.stringify(shippedRecord(name, id, { origin: originOf(site), bundleHash: site.bundleHash }), null, 2)}\n` }
  }))
}
