// The files of an integration the browser ships, put together the way any site's would be: its files, the manifest that declares it, the bundle
// hash of all of them, and the pin that records the hash and every file's digest. The build runs this once per shipped integration and embeds the
// result in the browser; nothing here reads a disk. Unit tests run it over scripts of their own.
import { bundleTree } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import { fromBundleTree } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'

/** What the build leaves in the browser: the files as text, by canonical path, the hash they were pinned under, and the pin itself. */
export interface EmbeddedBundle {
  readonly origin: string
  readonly bundleHash: string
  readonly pin: PinRecord
  readonly files: Readonly<Record<string, string>>
}

/** What one shipped integration's bundle is made of. */
export interface ShippedFiles {
  /** The origin the bundle is served as, under the name the browser reserves. */
  readonly origin: string
  readonly version: string
  /** Every file but the manifest, as text by canonical path (leading slash). */
  readonly pages: Readonly<Record<string, string>>
  /** The manifest text, given the paths (no leading slash) of the files it lists. */
  readonly manifest: (paths: readonly string[]) => string
}

export async function assembleShipped ({ origin, version, pages, manifest }: ShippedFiles): Promise<EmbeddedBundle> {
  const files: Record<string, string> = { ...pages, [MANIFEST_PATH]: manifest(Object.keys(pages).map((path) => path.slice(1))) }
  const encoder = new TextEncoder()
  const tree = await bundleTree(Object.entries(files).map(([path, text]) => ({ path, content: encoder.encode(text) })))
  // A fixed time: the same files always make the same pin, byte for byte.
  return { origin, bundleHash: tree.root, pin: fromBundleTree(origin, tree.root, tree.assets, version, 0), files }
}
