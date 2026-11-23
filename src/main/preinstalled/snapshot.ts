// A pre-installed site's files, checked against what the build vouches for, and kept in the browser for `filesFetch` to serve to the loader as the
// site would serve them (`../shipped-bundle/files-fetch.ts`).
import { DDOC_PATH } from '../../loader/ddoc-declaration.js'
import { installAddress } from '../integrations/install-entry-points.js'
import { listedFiles } from '../shipped-bundle/listed-files.js'
import type { PreinstalledSite } from './sites.js'

/** What the build leaves in the browser for one listed site: the files it reads and serves, as base64 by canonical path (leading slash). */
export interface EmbeddedSnapshot {
  readonly folder: string
  readonly files: Readonly<Record<string, string>>
}

/** The origin a listed site is added from, or why its address is none. */
export function originOf (site: Pick<PreinstalledSite, 'address' | 'folder'>): string {
  const parsed = installAddress(site.address)
  if (!parsed.ok) throw new Error(`${site.folder}: ${site.address} is not the address of a site`)
  return parsed.address.replace(/\/$/, '')
}

interface Judged {
  /** The files the bundle hash covers, by canonical path. */
  readonly listed: ReadonlyMap<string, Uint8Array>
}

/** What a snapshot must be for the build to carry it. Throws naming the folder and the first thing wrong. */
async function judge (site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): Promise<Judged> {
  const read = await listedFiles(originOf(site), files)
  if (!read.ok) throw new Error(`${site.folder}: ${read.reason}`)
  const declared = new Set((read.manifest.integrations ?? []).map((declaration) => declaration.id))
  if (site.ids.length === 0) throw new Error(`${site.folder}: no integration is listed to add`)
  const missing = site.ids.find((id) => !declared.has(id))
  if (missing !== undefined) throw new Error(`${site.folder}: the manifest declares no integration ${missing}`)
  if (read.bundleHash !== site.bundleHash) throw new Error(`${site.folder}: the files hash to ${read.bundleHash}, not the ${site.bundleHash} the list records`)
  return { listed: read.listed }
}

/** Throws unless `files` are the files `site` records, and every listed id is declared in them. Run by the build and again before an install. */
export async function checkSnapshot (site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): Promise<void> {
  await judge(site, files)
}

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64')

/** The snapshot the browser carries for `site`, from the files of its folder (by canonical path): the files the hash covers, and the site's hash tree when it published one. */
export async function assembleSnapshot (site: PreinstalledSite, files: ReadonlyMap<string, Uint8Array>): Promise<EmbeddedSnapshot> {
  const { listed } = await judge(site, files)
  const ddoc = files.get(DDOC_PATH)
  const kept = new Map([...listed, ...(ddoc === undefined ? [] : [[DDOC_PATH, ddoc] as const])])
  return { folder: site.folder, files: Object.fromEntries([...kept].map(([path, bytes]) => [path, toBase64(bytes)])) }
}

/** The files of an embedded snapshot, decoded. */
export function snapshotFiles (snapshot: EmbeddedSnapshot): ReadonlyMap<string, Uint8Array> {
  return new Map(Object.entries(snapshot.files).map(([path, text]) => [path, new Uint8Array(Buffer.from(text, 'base64'))]))
}
