// The files a bundle hash covers: the manifest, the entry page and every file `assets[]` lists, picked out of a set of files by canonical path and
// hashed as the loader hashes a bundle it fetched. A file the manifest does not list is no part of the bundle, so the hash of a folder is the hash
// the same files give when a site serves them. Pure: the files are handed in.
import { bundleTree } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { parseManifest } from '../../loader/manifest/manifest.js'
import type { Manifest } from '../../contracts/index.js'

export type ListedFiles =
  | {
    readonly ok: true
    readonly manifest: Manifest
    /** The files the hash covers, by canonical path. */
    readonly listed: ReadonlyMap<string, Uint8Array>
    readonly bundleHash: string
  }
  /** Why the files are not a bundle, in words for the developer who made them. */
  | { readonly ok: false, readonly reason: string }

/** What `files` (by canonical path) make of the site at `origin`: the files its manifest lists, and their bundle hash, or the first thing wrong. */
export async function listedFiles (origin: string, files: ReadonlyMap<string, Uint8Array>): Promise<ListedFiles> {
  const manifestBytes = files.get(MANIFEST_PATH)
  if (manifestBytes === undefined) return { ok: false, reason: `the files hold no ${MANIFEST_PATH}` }
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(manifestBytes)
  } catch {
    return { ok: false, reason: 'the manifest is not UTF-8 text' }
  }
  const parsed = parseManifest(text)
  if (!parsed.ok) return { ok: false, reason: `the manifest does not read: ${parsed.reason}` }
  const listed = new Map<string, Uint8Array>([[MANIFEST_PATH, manifestBytes]])
  for (const path of [parsed.manifest.entry, ...parsed.manifest.assets ?? []]) {
    const canonical = entryCanonicalPath(origin, path)
    const bytes = canonical === null ? undefined : files.get(canonical)
    if (canonical === null || bytes === undefined) return { ok: false, reason: `the manifest lists ${path}, which the files do not hold` }
    listed.set(canonical, bytes)
  }
  try {
    const tree = await bundleTree([...listed].map(([path, content]) => ({ path, content })))
    return { ok: true, manifest: parsed.manifest, listed, bundleHash: tree.root }
  } catch (error) {
    return { ok: false, reason: `the files cannot be hashed as a bundle: ${error instanceof Error ? error.message : String(error)}` }
  }
}
