// Persisting an accepted bundle: staged files committed into the code cache,
// then the pin record, then the hash tree the site published with it. Split
// out of index.ts (Rule 2), which keeps the update decision; this file only
// ever runs once that decision said "install". See README.md's Design notes
// for what is written, when, and what a crash part-way through leaves behind.

import type { Manifest } from '../../contracts/index.js'
import type { BundleTree } from '../../broker/policy/bundle-hash.js'
import { fromBundleTree } from '../../broker/policy/pin.js'
import type { ContentAddress, PinRecord } from '../../broker/policy/pin.js'
import type { StagedAsset } from '../fetch/asset.js'
import type { DdocDeclaration } from '../ddoc-declaration.js'
import type { CreateLoaderOptions, LoadInstalled, LoadRejected } from '../index.js'
import { leafOf } from '../leaf-hash.js'
import { clearStagingOf } from './storage.js'
import { linkPinnedModules } from './library-link.js'
import type { LoaderStorage } from './storage.js'
import { warnUndeclaredReferences } from '../fetch/undeclared-assets.js'

/** Does the file already in the code cache at `path` hash to `leaf`? False for anything unreadable -- the caller then rewrites it. */
async function onDiskLeafIs (storage: LoaderStorage, origin: string, path: string, leaf: string): Promise<boolean> {
  const stream = await storage.readAssetStream(origin, path)
  if (stream === undefined) return false
  try {
    return await leafOf(path, stream.byteLength, stream.chunks) === leaf
  } catch {
    return false
  }
}

/**
 * Is `tree` the bundle the pin already names, fetched again because its files on disk are marked as damaged? The person
 * allowed exactly this, so there is nothing to ask and only files to rewrite.
 */
export async function repairsPinned (storage: LoaderStorage, origin: string, pin: PinRecord | null, tree: BundleTree): Promise<boolean> {
  return pin?.bundleHash === tree.root && await storage.readFullCheckMark(origin)
}

/** Evidence, not identity: failing to store it is logged and never fails the install that carried it. */
async function storeDdoc (storage: LoaderStorage, origin: string, declaration: DdocDeclaration | undefined): Promise<void> {
  try {
    await storage.writeDdoc(origin, declaration)
  } catch (error) {
    console.error('[loader] could not store the published DDOC hash tree', origin, error)
  }
}

/** What follows a written pin is clean-up: a failure is logged, and the install stands. The next start sweeps what is left. */
async function cleanUp (origin: string, step: () => Promise<void>): Promise<void> {
  try {
    await step()
  } catch (error) {
    console.error('[loader] could not clean up after an install', origin, error)
  }
}

/**
 * Commits every staged file whose bytes differ from what the code cache
 * already holds at that path, then writes the pin -- unless the bundle is
 * the one already pinned, which keeps its record (and its `pinnedAt`).
 * Comparing against the bytes on DISK, never the old pin's leaf, is what
 * lets a corrupted cache heal: a file that no longer matches is rewritten
 * even when its pinned leaf is unchanged.
 *
 * Never prunes: a page still running the previous bundle may lazily load
 * one of its old files, so those stay on disk (and servable, see
 * electron/serve.ts's `retainedAssets`) until the next start prunes them.
 */
async function install (
  storage: LoaderStorage,
  canonicalOrigin: string,
  manifest: Manifest,
  tree: BundleTree,
  entries: readonly StagedAsset[],
  declaration: DdocDeclaration | undefined,
  content: ContentAddress | undefined,
  now: number,
  existingPin: PinRecord | null | undefined
): Promise<{ readonly pin: PinRecord, readonly changed: boolean }> {
  let changed = false
  for (const entry of entries) {
    if (await onDiskLeafIs(storage, canonicalOrigin, entry.path, entry.leaf)) continue
    await storage.commitStaged(canonicalOrigin, entry.staged, entry.path)
    changed = true
  }
  const unchanged = existingPin !== null && existingPin !== undefined && existingPin.bundleHash === tree.root
  if (unchanged && content !== undefined && !sameContent(existingPin.content, content)) {
    // The same bundle under another CID: the pin must name the new one, or every update check fetches the bundle again.
    const moved = fromBundleTree(canonicalOrigin, existingPin.bundleHash, existingPin.assets, existingPin.version, existingPin.pinnedAt, content)
    await storage.writePin(canonicalOrigin, moved)
    await storeDdoc(storage, canonicalOrigin, declaration)
    await cleanUp(canonicalOrigin, async () => { await clearStagingOf(storage, canonicalOrigin, entries) })
    return { pin: moved, changed }
  }
  const pin = unchanged ? existingPin : fromBundleTree(canonicalOrigin, tree.root, tree.assets, manifest.version, now, content)
  if (!unchanged) {
    // Removed first, so a crash before the new one is written reads as "not
    // published" against the new pin, never as the old pin's tree failing.
    await storeDdoc(storage, canonicalOrigin, undefined)
    await storage.writePin(canonicalOrigin, pin)
    changed = true
    await warnUndeclaredReferences(storage, canonicalOrigin, manifest, tree)
  }
  await storeDdoc(storage, canonicalOrigin, declaration)
  await cleanUp(canonicalOrigin, async () => { await clearStagingOf(storage, canonicalOrigin, entries) })
  return { pin, changed }
}

function sameContent (a: ContentAddress | undefined, b: ContentAddress): boolean {
  return a !== undefined && a.identity === b.identity && a.type === b.type && a.via === b.via && a.record === b.record && a.block === b.block && a.pointersVerified === b.pointersVerified && a.followed === b.followed && a.version === b.version &&
    a.answeredBy?.id === b.answeredBy?.id && a.answeredBy?.provider === b.answeredBy?.provider && a.answeredBy?.proven === b.answeredBy?.proven &&
    a.reader?.row === b.reader?.row && a.resolver?.row === b.resolver?.row && a.resolver?.provider === b.resolver?.provider && a.resolver?.proven === b.resolver?.proven && (a.resolver?.provedBy ?? []).join() === (b.resolver?.provedBy ?? []).join()
}

/**
 * Wraps install() so a storage failure resolves to one of load()'s own
 * documented outcomes instead of an uncaught exception, then fires
 * `options.onInstalled` -- exactly once per real install, never on a path
 * that only returns a prompt outcome; a failure there is logged, not
 * thrown (see `CreateLoaderOptions.onInstalled`).
 *
 * Once the pin is written, each library module the manifest declares is linked to the shared copy when one is held
 * (`library-link.ts`), so the module is on disk once; a link that cannot be made costs disk and never the install.
 *
 * `existingPin`: the parsed pin this install replaces, `null` for one that
 * exists but did not parse, `undefined` when nothing was ever pinned (TOFU).
 */
export async function installAndNotify (
  options: CreateLoaderOptions,
  canonicalOrigin: string,
  manifest: Manifest,
  tree: BundleTree,
  entries: readonly StagedAsset[],
  declaration: DdocDeclaration | undefined,
  content: ContentAddress | undefined,
  existingPin: PinRecord | null | undefined
): Promise<LoadInstalled | LoadRejected> {
  let installed: { readonly pin: PinRecord, readonly changed: boolean }
  try {
    installed = await install(options.storage, canonicalOrigin, manifest, tree, entries, declaration, content, options.now(), existingPin)
    // The pin now says what a consent record had to: the app is held, whole.
    await cleanUp(canonicalOrigin, async () => { await options.storage.writePending(canonicalOrigin, undefined) })
  } catch (error) {
    // The raw message is a node:fs one and carries the absolute host path it
    // failed on. policy/paths.ts's CONFINEMENT_ERROR_CODE states the rule:
    // the detail is for the local log, and a path oracle is a hazard on its
    // own, so what is RETURNED names the origin and the stage and nothing
    // about this machine.
    console.error('[loader] install failed', canonicalOrigin, error)
    await clearStagingOf(options.storage, canonicalOrigin, entries).catch((clearError: unknown) => {
      console.error('[loader] could not clear a failed install\'s staging area', canonicalOrigin, clearError)
    })
    return { outcome: 'rejected', reason: `the bundle for ${canonicalOrigin} could not be written to local storage` }
  }
  if (options.libraries !== undefined) await linkPinnedModules(options.storage, options.libraries, canonicalOrigin, manifest)
  let servingFailed = false
  if (options.onInstalled !== undefined) {
    try {
      await options.onInstalled(canonicalOrigin)
    } catch (error) {
      console.error('[loader] onInstalled hook failed', canonicalOrigin, error)
      servingFailed = true
    }
  }
  return { outcome: 'installed', canonicalOrigin, manifest, pin: installed.pin, ...(servingFailed ? { servingFailed: true as const } : {}) }
}
