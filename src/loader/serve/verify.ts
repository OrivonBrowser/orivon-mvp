// Verifying a pinned bundle against the files on disk -- ADR-0007's "the cached tree is re-verified at every load", in two steps
// that run at different times (ADR-0117).
//
// At a start, `pinHoldsItsBundleHash` and `readManifestAgainstPin` check what is enough to answer for an app's manifest and its
// grants: the pin's own leaves produce its bundle hash, and the manifest on disk is the file the pin names, with no other file read.
// `verifyOnFirstUse` then hashes the whole tree once per run, when the app is first asked for a byte, so a start pays for the apps a
// person opens rather than for every app installed. `verifyPinnedTree` is the whole-tree check itself, and what an install runs
// before it serves.
//
// STREAMED, leaf by leaf (leaf-hash.ts): no asset is ever read whole, so verifying a 512 MiB bundle costs a read of it, not 512 MiB
// of memory. The leaf construction and the root stay bundle-hash.ts's own (`leafPrefix`, `bundleTreeFromLeaves`), never a second
// copy here. A file changed on disk after its app's check has run is not caught until the next run.

import { bundleTreeFromLeaves } from '../../broker/policy/bundle-hash.js'
import type { LeafEntry } from '../../broker/policy/bundle-hash.js'
import { MANIFEST_PATH } from '../../broker/policy/canonical-path.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { leafOf } from '../leaf-hash.js'
import type { LoaderStorage } from '../cache/storage.js'

/**
 * True only if every asset `pin` claims is still readable and hashes to its
 * pinned leaf, AND those leaves together still produce `pin.bundleHash`.
 * False for anything else -- a missing/unreadable asset, a changed byte
 * anywhere, a pin record whose leaves no longer add up to its own root, or
 * a set bundleTreeFromLeaves() refuses.
 *
 * DELIBERATELY ALL-OR-NOTHING. `pin.bundleHash` is this bundle's ONE
 * identity (ADR-0009); a single changed byte anywhere in the tree is not
 * "this one file is stale", it is "this is not the bundle that was pinned".
 */
export async function verifyPinnedTree (storage: LoaderStorage, origin: string, pin: PinRecord): Promise<boolean> {
  const leaves: LeafEntry[] = []
  for (const asset of pin.assets) {
    const stream = await storage.readAssetStream(origin, asset.path)
    if (stream === undefined) return false
    let leaf: string
    try {
      leaf = await leafOf(asset.path, stream.byteLength, stream.chunks)
    } catch {
      return false
    }
    if (leaf !== asset.leaf) return false
    leaves.push({ path: asset.path, byteLength: stream.byteLength, leaf })
  }

  return await leavesMakeBundleHash(leaves, pin.bundleHash)
}

/** Whether `leaves` produce `bundleHash`; false for a set `bundleTreeFromLeaves` refuses. */
async function leavesMakeBundleHash (leaves: readonly LeafEntry[], bundleHash: string): Promise<boolean> {
  try {
    return (await bundleTreeFromLeaves(leaves)).root === bundleHash
  } catch {
    // A pin record came from parsePinRecord, which enforces the same structural
    // rules -- reaching this means the disk produced something that record
    // would not have accepted. Fail closed like any other mismatch.
    return false
  }
}

/**
 * Whether the leaves `pin` records, taken as they are, produce `pin.bundleHash`: the pin agrees with itself, and no file is read.
 *
 * The pin records no byte lengths, and a length is not part of what the root is made of (each leaf already commits to its own), so
 * every length is given as 0: the size limits `bundleTreeFromLeaves` also checks were checked when the bundle was installed, and
 * `verifyPinnedTree` checks them again against the real files.
 */
export async function pinHoldsItsBundleHash (pin: PinRecord): Promise<boolean> {
  return await leavesMakeBundleHash(pin.assets.map((asset) => ({ path: asset.path, byteLength: 0, leaf: asset.leaf })), pin.bundleHash)
}

/**
 * `origin`'s manifest, as the bytes on disk, only when they hash to the leaf `pin` records for the manifest; undefined for anything
 * else (no such file, other bytes, a pin that lists none). Reads that one file and no other. The caller parses the bytes returned, so
 * what it reads is exactly what was hashed.
 */
export async function readManifestAgainstPin (storage: LoaderStorage, origin: string, pin: PinRecord): Promise<Uint8Array | undefined> {
  const pinned = pin.assets.find((asset) => asset.path === MANIFEST_PATH)
  const bytes = await storage.readAsset(origin, MANIFEST_PATH)
  if (pinned === undefined || bytes === undefined) return undefined
  try {
    return await leafOf(MANIFEST_PATH, bytes.length, [bytes]) === pinned.leaf ? bytes : undefined
  } catch {
    return undefined
  }
}

/**
 * `verifyPinnedTree` for `pin`, held back until the first call and run once: every call, from however many requests, is answered by
 * the same verification. When it fails, `onFailed` runs before any caller is told, and a failure of its own is logged and changes
 * nothing: the answer stays false.
 */
export function verifyOnFirstUse (storage: LoaderStorage, origin: string, pin: PinRecord, onFailed: () => Promise<void>): () => Promise<boolean> {
  let verified: Promise<boolean> | undefined
  const verify = async (): Promise<boolean> => {
    if (await verifyPinnedTree(storage, origin, pin).catch(() => false)) return true
    try {
      await onFailed()
    } catch (error) {
      console.error('[loader] could not record that', origin, 'failed its check:', error)
    }
    return false
  }
  return async () => await (verified ??= verify())
}
