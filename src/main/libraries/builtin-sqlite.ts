// The SQLite library Orivon ships: the engine's `sqlite3.wasm` that the shim's bundler plugin hands every port. A site that
// declares it by this hash is served the one copy this computer keeps. The port still ships the file: the copy is served only once the site's own pinned file hashes to the declared hash.
import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import type { LibraryRef } from '../../integrations/library-ref.js'

/**
 * The copy of the pinned engine package (`@sqlite.org/sqlite-wasm`). A new engine release changes the hash, and
 * `tests/builtin-sqlite.test.ts` fails until this and every port's declaration name the new one.
 */
export const SQLITE_LIBRARY: LibraryRef = {
  id: 'lib.sqlite3',
  version: '3.53.4-build1',
  sha256: '2ee8f3dab694532afc8840e07703127287662d08b74e6ff50491ce63f00d5752'
}

export const SQLITE_LIBRARY_ROW_ID = 'builtin:sqlite3'
export const SQLITE_LIBRARY_NAME = 'SQLite (sqlite3.wasm)'
/** The bundled mark of SQLite, shown beside its row and beside the copy of this build in the Libraries list. */
export const SQLITE_LIBRARY_MARK = 'sqlite'

/** The registry row that states the library this build ships by its hash; the copies themselves are the store's. */
export const sqliteLibrarySource = (): readonly NewBuiltIn[] =>
  [{ builtIn: true, id: SQLITE_LIBRARY_ROW_ID, type: 'library', key: 'library', name: SQLITE_LIBRARY_NAME, installedAt: 0, library: SQLITE_LIBRARY, icon: SQLITE_LIBRARY_MARK }]
