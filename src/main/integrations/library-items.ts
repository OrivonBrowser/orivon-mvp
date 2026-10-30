// What an install does for a library, which asks nothing: proves the module is the file the declaration names before
// anything is written, and afterwards keeps it among the shared copies so the next site that carries it is served the same
// bytes. Keeping is a cache fill: a copy that cannot be kept costs a later download and never fails the install.
import { createHash } from 'node:crypto'
import type { Integration } from '../../contracts/index.js'
import { libraryRefOf } from '../../libraries/library-ref.js'
import { MAX_LIBRARY_BYTES } from '../libraries/library-store.js'
import type { LibraryStore } from '../libraries/library-store.js'
import type { BundleFiles } from './conformance-at-install.js'
import { fileMissing, glueRefused, moduleHash } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/** Why a library's module cannot be added: it is not in the bundle, it is not the declared file, or it is not WebAssembly. */
export async function checkLibrary (declaration: Integration, files: BundleFiles): Promise<RunRefusal | undefined> {
  if (declaration.type !== 'library') return undefined
  const bytes = await files.read(declaration.module, MAX_LIBRARY_BYTES)
  if (bytes === undefined) return fileMissing(files.origin, declaration.module)
  if (createHash('sha256').update(bytes).digest('hex') !== declaration.hash) return moduleHash(declaration.module)
  if (!declaration.module.endsWith('.wasm') || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) return glueRefused(declaration.module, 'a library is a WebAssembly module')
  return undefined
}

/** Keeps the module of each library declaration among the shared copies. */
export async function keepLibraries (store: Pick<LibraryStore, 'keep'>, origin: string, declarations: readonly Integration[], files: BundleFiles): Promise<void> {
  for (const declaration of declarations) {
    if (declaration.type !== 'library') continue
    const ref = libraryRefOf(declaration)
    try {
      const bytes = ref === null ? undefined : await files.read(declaration.module, MAX_LIBRARY_BYTES)
      if (ref !== null && bytes !== undefined) await store.keep(ref, origin, { byteLength: bytes.byteLength, chunks: (async function * () { yield bytes })() })
    } catch (error) {
      console.warn(`[libraries] ${declaration.library} was not kept:`, error)
    }
  }
}
