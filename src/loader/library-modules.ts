// What the loader knows of the shared copies of library modules, used by the fetch (a held module is not asked of the site),
// the install (a pinned module is linked to the held copy) and the serve (a held copy answers for the pinned file).
import { createHash } from 'node:crypto'
import type { Manifest } from '../contracts/index.js'
import { libraryRefOf } from '../integrations/library-ref.js'
import type { LibraryRef } from '../integrations/library-ref.js'
import type { LoaderStorage, OpenedAsset } from './cache/storage.js'
import { entryCanonicalPath } from './fetch/asset.js'

/** What keeping a copy answered: whether it is held, and why not when it is not (`LibraryStore.keep` is the one implementation). */
export interface KeepAnswer {
  readonly ok: boolean
  readonly reason?: string
}

/** What the loader asks of the shared copies; `src/main/libraries/library-store.ts` is the one implementation. */
export interface LibrarySource {
  open: (sha256: string) => Promise<OpenedAsset | undefined>
  /** The file of the copy held for this hash, which a pinned file is linked to; undefined when none is held intact. */
  pathOf: (sha256: string) => string | undefined
  keep: (ref: LibraryRef, origin: string, source: { readonly byteLength: number, readonly chunks: AsyncIterable<Uint8Array> }) => Promise<KeepAnswer>
  noteUse: (sha256: string, origin: string) => Promise<void>
  /**
   * Says the held copy for this hash was read to its end and does not hash to it: it is served and linked no more until bytes that do replace it, and nothing is removed.
   * `identity` is the one `open` gave for the file that was hashed, so that a file which replaced it meanwhile is not marked.
   */
  markUnusable: (sha256: string, identity: string) => Promise<void>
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

export async function sha256Of (asset: OpenedAsset): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of asset.read(0, asset.byteLength - 1)) hash.update(chunk)
  return hash.digest('hex')
}

/**
 * The shared copies a download for `origin` may take a declared module from: only when the site is already kept here.
 * Before it is, the site is asked for every file it declares whether or not a copy is held, because a site that sees
 * a declared module go unrequested learns that this computer holds it.
 */
export async function librariesForKept (libraries: LibrarySource | undefined, storage: LoaderStorage, origin: string | null): Promise<LibrarySource | undefined> {
  return libraries !== undefined && origin !== null && await storage.readPin(origin) !== undefined ? libraries : undefined
}
