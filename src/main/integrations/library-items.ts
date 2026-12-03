// What an install does for a library, which asks nothing: proves the module is the file the declaration names before
// anything is written, and afterwards keeps it among the shared copies so the next site that carries it is served the same
// bytes. Keeping is a cache fill: a copy that cannot be kept costs a later download and never fails the install.
import { createHash } from 'node:crypto'
import type { Integration } from '../../contracts/index.js'
import { gluePathOf } from '../../integrations/component-files.js'
import { libraryRefOf } from '../../integrations/library-ref.js'
import { libraryGlueRefusal } from '@orivon/shim/wasi-p2/glue-check.js'
import { MAX_LIBRARY_BYTES } from '../libraries/library-store.js'
import type { LibraryStore } from '../libraries/library-store.js'
import { MAX_GLUE_BYTES } from './component-checks.js'
import type { BundleFiles } from './conformance-at-install.js'
import { fileMissing, glueRefused, moduleHash } from './run-refusals.js'
import type { RunRefusal } from './run-refusals.js'

/**
 * Why a library's module cannot be added: it is not in the bundle, it is not the declared file, it is not WebAssembly, or jco's output
 * beside it (a library a component links has one) names more than a library may be given.
 */
export async function checkLibrary (declaration: Integration, files: BundleFiles): Promise<RunRefusal | undefined> {
  if (declaration.type !== 'library') return undefined
  const bytes = await files.read(declaration.module, MAX_LIBRARY_BYTES)
  if (bytes === undefined) return fileMissing(files.origin, declaration.module)
  if (createHash('sha256').update(bytes).digest('hex') !== declaration.hash) return moduleHash(declaration.module)
  if (!declaration.module.endsWith('.wasm') || bytes[0] !== 0x00 || bytes[1] !== 0x61 || bytes[2] !== 0x73 || bytes[3] !== 0x6d) return glueRefused(declaration.module, 'a library is a WebAssembly module')
  const gluePath = gluePathOf(declaration.module)
  const glue = await files.read(gluePath, MAX_LIBRARY_BYTES)
  if (glue !== undefined && glue.byteLength > MAX_GLUE_BYTES) return glueRefused(gluePath, 'its glue is larger than a library may ship')
  const refusal = glue === undefined ? null : libraryGlueRefusal(new TextDecoder().decode(glue))
  return refusal === null ? undefined : glueRefused(gluePath, refusal)
}

/** Keeps the module of each library declaration among the shared copies. */
export async function keepLibraries (store: Pick<LibraryStore, 'keep'>, origin: string, declarations: readonly Integration[], files: BundleFiles): Promise<void> {
  for (const declaration of declarations) {
    if (declaration.type !== 'library') continue
    const ref = libraryRefOf(declaration)
    try {
      const bytes = ref === null ? undefined : await files.read(declaration.module, MAX_LIBRARY_BYTES)
      if (ref === null || bytes === undefined) continue
      const kept = await store.keep(ref, origin, { byteLength: bytes.byteLength, chunks: (async function * () { yield bytes })() })
      if (!kept.ok) console.warn(`[libraries] ${declaration.library} was not kept: ${kept.reason}`)
    } catch (error) {
      console.warn(`[libraries] ${declaration.library} was not kept:`, error)
    }
  }
}
