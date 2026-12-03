// Making a pinned library module the held copy: the pinned file is replaced by a hard link to the shared file, so the bytes
// are on disk once however many sites pin them. A link is made only after both files are shown to hash to the hash the
// manifest declares, and a pinned file is never opened for writing, so nothing written through one name reaches the other.
import type { Manifest } from '../../contracts/index.js'
import type { LibraryRef } from '../../integrations/library-ref.js'
import { libraryModules, sha256Of } from '../library-modules.js'
import type { LibrarySource } from '../library-modules.js'
import type { LoaderStorage } from './storage.js'

/** Whether the pinned file at `path` is, on return, the file held for `ref`: already linked, or replaced by a link now. */
export async function linkPinnedModule (storage: LoaderStorage, libraries: LibrarySource, origin: string, path: string, ref: LibraryRef): Promise<boolean> {
  const from = libraries.pathOf(ref.sha256)
  if (from === undefined || storage.linkAsset === undefined) return false
  const held = await libraries.open(ref.sha256)
  if (held === undefined) return false
  const own = await storage.openAsset(origin, path)
  if (own === undefined) {
    await held.close()
    return false
  }
  let identity: string
  let matches: boolean
  try {
    identity = own.identity
    if (identity === held.identity) return true
    matches = own.byteLength === held.byteLength && await sha256Of(own) === ref.sha256 && await sha256Of(held) === ref.sha256
  } finally {
    await own.close()
    await held.close()
  }
  // Both handles are closed first: Windows refuses to rename over a file that is open.
  return matches && await storage.linkAsset(origin, path, from, identity)
}

/** Links each library module `manifest` declares that the site has pinned and a copy is held for. A failure costs disk, never the install. */
export async function linkPinnedModules (storage: LoaderStorage, libraries: LibrarySource, origin: string, manifest: Manifest): Promise<void> {
  for (const [path, ref] of libraryModules(origin, manifest)) {
    await linkPinnedModule(storage, libraries, origin, path, ref).catch((error: unknown) => {
      console.warn('[loader] a pinned library module was not linked to the shared copy', origin, error)
    })
  }
}
