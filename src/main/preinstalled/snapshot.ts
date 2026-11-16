// A pre-installed site's files, checked against what the build vouches for, and served to the loader as the site would serve them. The
// install then reads, fetches, verifies and pins them through the loader's own path, so a copy added from a snapshot is the copy the same
// files add from the network.
import { bundleTree } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { DDOC_PATH } from '../../loader/ddoc-declaration.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import type { Fetch, FetchResponse } from '../../loader/fetch/budget.js'
import type { FarEndResolver } from '../../loader/fetch/install-origin.js'
import { parseManifest } from '../../loader/manifest/manifest.js'
import { installAddress } from '../integrations/install-entry-points.js'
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
  const origin = originOf(site)
  const manifestBytes = files.get(MANIFEST_PATH)
  if (manifestBytes === undefined) throw new Error(`${site.folder}: the files hold no ${MANIFEST_PATH}`)
  const parsed = parseManifest(new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes))
  if (!parsed.ok) throw new Error(`${site.folder}: the manifest does not read: ${parsed.reason}`)
  const listed = new Map<string, Uint8Array>([[MANIFEST_PATH, manifestBytes]])
  for (const path of [parsed.manifest.entry, ...parsed.manifest.assets ?? []]) {
    const canonical = entryCanonicalPath(origin, path)
    const bytes = canonical === null ? undefined : files.get(canonical)
    if (canonical === null || bytes === undefined) throw new Error(`${site.folder}: the manifest lists ${path}, which the files do not hold`)
    listed.set(canonical, bytes)
  }
  const declared = new Set((parsed.manifest.integrations ?? []).map((declaration) => declaration.id))
  if (site.ids.length === 0) throw new Error(`${site.folder}: no integration is listed to add`)
  const missing = site.ids.find((id) => !declared.has(id))
  if (missing !== undefined) throw new Error(`${site.folder}: the manifest declares no integration ${missing}`)
  const tree = await bundleTree([...listed].map(([path, content]) => ({ path, content })))
  if (tree.root !== site.bundleHash) throw new Error(`${site.folder}: the files hash to ${tree.root}, not the ${site.bundleHash} the list records`)
  return { listed }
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

const NOT_FOUND = 404

function responseOf (url: string, bytes: Uint8Array | undefined): FetchResponse {
  const body = bytes ?? new Uint8Array(0)
  return {
    ok: bytes !== undefined,
    status: bytes === undefined ? NOT_FOUND : 200,
    url,
    headers: { get: (name) => name.toLowerCase() === 'content-length' ? String(body.length) : null },
    body: new ReadableStream<Uint8Array>({ start (controller) { if (body.length > 0) controller.enqueue(body); controller.close() } }),
    arrayBuffer: async () => body.buffer.slice(body.byteOffset, body.byteOffset + body.byteLength) as ArrayBuffer
  }
}

/** The site served from its files: a file it holds answers, and any other path of the origin is not found. A request for another origin is refused, as a fetch must never answer for one. */
export function snapshotFetch (origin: string, files: ReadonlyMap<string, Uint8Array>): Fetch {
  return async (url) => {
    const parsed = new URL(url)
    if (parsed.origin !== origin) throw new Error(`a snapshot of ${origin} cannot answer for ${parsed.origin}`)
    return responseOf(url, files.get(parsed.pathname) ?? files.get(decodeURIComponent(parsed.pathname)))
  }
}

/** Names nothing: the files are in hand, so no lookup is made and no address is handed to the fetch. */
export const SNAPSHOT_RESOLVER: FarEndResolver = Object.assign(
  async (): Promise<readonly string[]> => await Promise.reject(new Error('a snapshot resolves no name')),
  { atFarEnd: () => true }
)
