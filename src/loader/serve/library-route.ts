// A pinned site that declares a library serves the module at its declared path from the shared copy, when this computer
// holds one, and from its own pinned file otherwise, which it then keeps for the next site. The two answers are the same
// bytes: the shared copy is only used once the site's own file is shown to hash to the declared hash, so a site cannot
// declare a hash it does not ship to learn whether the copy is held, and the page cannot tell which one it was given.
// Both answers are local reads, so the load takes no longer when the copy is absent. A site that is not served from its
// pin (an online site) never reaches this file: it loads its own copy.
import { createHash } from 'node:crypto'
import type { Manifest } from '../../contracts/index.js'
import { libraryRefOf } from '../../libraries/library-ref.js'
import type { LibraryRef } from '../../libraries/library-ref.js'
import { entryCanonicalPath } from '../fetch/bundle.js'
import type { LoaderStorage, OpenedAsset } from '../cache/storage.js'
import type { ServableFile } from './asset.js'

/** What the loader asks of the shared copies; `src/main/libraries/library-store.ts` is the one implementation. */
export interface LibrarySource {
  open: (sha256: string) => Promise<OpenedAsset | undefined>
  keep: (ref: LibraryRef, origin: string, source: { readonly byteLength: number, readonly chunks: AsyncIterable<Uint8Array> }) => Promise<unknown>
  noteUse: (sha256: string, origin: string) => Promise<void>
  remove: (sha256: string) => Promise<boolean>
}

export interface LibraryRoutes {
  /** The shared copy to serve for the pinned file at `canonicalPath`, or undefined to serve the site's own file. */
  servable: (canonicalPath: string) => Promise<ServableFile | undefined>
}

/** The module path of each library the manifest declares, by canonical path. A path two declarations share keeps the first. */
export function libraryModules (origin: string, manifest: Manifest): ReadonlyMap<string, LibraryRef> {
  const modules = new Map<string, LibraryRef>()
  for (const declaration of manifest.integrations ?? []) {
    if (declaration.type !== 'library' || !declaration.module.endsWith('.wasm')) continue
    const ref = libraryRefOf(declaration)
    const path = entryCanonicalPath(origin, declaration.module)
    if (ref !== null && path !== null && !modules.has(path)) modules.set(path, ref)
  }
  return modules
}

async function sha256Of (asset: OpenedAsset): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of asset.read(0, asset.byteLength - 1)) hash.update(chunk)
  return hash.digest('hex')
}

/** `origin`'s library routes, or undefined when its manifest declares no library. */
export function createLibraryRoutes (storage: LoaderStorage, origin: string, manifest: Manifest, source: LibrarySource): LibraryRoutes | undefined {
  const modules = libraryModules(origin, manifest)
  if (modules.size === 0) return undefined
  /** Whether the site's own file for a module is the module its declaration names, found once for the life of the handler. */
  const ownCopy = new Map<string, Promise<boolean>>()
  const kept = new Map<string, Promise<void>>()
  const noted = new Set<string>()

  const ownCopyMatches = (path: string, ref: LibraryRef): Promise<boolean> => {
    const known = ownCopy.get(path)
    if (known !== undefined) return known
    const found = (async () => {
      const own = await storage.openAsset(origin, path)
      if (own === undefined) return false
      try {
        return await sha256Of(own) === ref.sha256
      } finally {
        await own.close()
      }
    })().catch(() => false)
    ownCopy.set(path, found)
    return found
  }

  const keepOwnCopy = async (path: string, ref: LibraryRef): Promise<void> => {
    const own = await storage.openAsset(origin, path)
    if (own === undefined) return
    try {
      await source.keep(ref, origin, { byteLength: own.byteLength, chunks: own.read(0, own.byteLength - 1) })
    } finally {
      await own.close()
    }
  }

  return {
    servable: async (path) => {
      const ref = modules.get(path)
      if (ref === undefined || !await ownCopyMatches(path, ref)) return undefined
      const shared = await source.open(ref.sha256).catch(() => undefined)
      if (shared === undefined) {
        if (!kept.has(path)) kept.set(path, keepOwnCopy(path, ref).catch((error: unknown) => { console.warn('[libraries] a library was not kept:', error) }))
        return undefined
      }
      const { byteLength, identity } = shared
      let sound = false
      try {
        sound = await sha256Of(shared) === ref.sha256
      } catch {
        sound = false
      }
      await shared.close()
      if (!sound) {
        void source.remove(ref.sha256).catch(() => {})
        return undefined
      }
      if (!noted.has(path)) {
        noted.add(path)
        void source.noteUse(ref.sha256, origin).catch(() => {})
      }
      return { canonicalPath: path, byteLength, identity, reopen: async () => await source.open(ref.sha256) }
    }
  }
}
