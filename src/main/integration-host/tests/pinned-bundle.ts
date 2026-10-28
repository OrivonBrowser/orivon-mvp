// A bundle pinned into the loader's in-memory storage, the way an install leaves it.
import { bundleTree } from '../../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../../broker/policy/pin.js'
import { manifestJson, memoryStorage, utf8 } from '../../../loader/tests/test-helpers.js'

export const INDEX = '<h1>the integration</h1>'
export const SCRIPT = 'window.integration = true'

export type Storage = ReturnType<typeof memoryStorage>

/** Writes the files of a bundle and its pin into `storage`, and returns the hash the pin carries. */
export async function pinInto (storage: Storage, origin: string, files: Record<string, string> = {}): Promise<string> {
  const entries = Object.entries({ '/.well-known/orivon.json': manifestJson(), '/index.html': INDEX, '/page.js': SCRIPT, ...files }).map(([path, text]) => ({ path, content: utf8(text) }))
  const tree = await bundleTree(entries)
  for (const entry of entries) await storage.writeAsset(origin, entry.path, entry.content)
  await storage.writePin(origin, fromBundleTree(origin, tree.root, tree.assets, '1.0.0', 0))
  return tree.root
}

export async function pinned (origin: string, files: Record<string, string> = {}): Promise<{ storage: Storage, bundleHash: string }> {
  const storage = memoryStorage()
  return { storage, bundleHash: await pinInto(storage, origin, files) }
}
