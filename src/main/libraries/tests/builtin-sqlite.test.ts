import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { LibraryIntegration } from '../../../contracts/index.js'
import { libraryRefOf, parseLibraryId } from '../../../integrations/library-ref.js'
import { readIntegrations } from '../../../loader/manifest/integrations.js'
import { shimAssets, sqliteLibraryDeclaration } from '../../../shim/bundler/esbuild-plugin.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { describeBuiltins } from '../../integrations/builtins/index.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { SQLITE_LIBRARY, SQLITE_LIBRARY_MARK, SQLITE_LIBRARY_NAME, SQLITE_LIBRARY_ROW_ID, sqliteLibrarySource } from '../builtin-sqlite.js'

const packageFile = (name: string): string => createRequire(import.meta.url).resolve(`@sqlite.org/sqlite-wasm/${name}`)
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex')

describe('the SQLite library Orivon ships', () => {
  it('is pinned to the hash of the engine package\'s sqlite3.wasm: a new engine release fails here until the pin names it', () => {
    const wasm = readFileSync(packageFile('sqlite3.wasm'))
    expect(sha256(wasm)).toBe(SQLITE_LIBRARY.sha256)
    const { version } = JSON.parse(readFileSync(packageFile('package.json'), 'utf8')) as { version: string }
    expect(version).toBe(SQLITE_LIBRARY.version)
  })

  it('is the file shimAssets() hands a port, and the declaration a port states for it names the same copy', () => {
    const [asset] = shimAssets()
    expect(asset?.name).toBe('sqlite3.wasm')
    expect(sha256(readFileSync(asset?.path ?? ''))).toBe(SQLITE_LIBRARY.sha256)
    expect(asset?.library).toEqual(sqliteLibraryDeclaration('sqlite3.wasm'))
    const declaration = sqliteLibraryDeclaration()
    expect(libraryRefOf(declaration)).toEqual(SQLITE_LIBRARY)
    expect(parseLibraryId(declaration.library)).toMatchObject({ id: SQLITE_LIBRARY.id, version: SQLITE_LIBRARY.version })
    expect(declaration.name).toBe(SQLITE_LIBRARY_NAME)
  })

  it('takes the path the port serves the file at, and changes nothing else', () => {
    expect(sqliteLibraryDeclaration('server/sqlite3.wasm')).toEqual({ ...sqliteLibraryDeclaration(), module: 'server/sqlite3.wasm' })
  })

  it('reads as a library declaration of a manifest, and of the type the contract states', () => {
    const declaration: LibraryIntegration = sqliteLibraryDeclaration()
    const read = readIntegrations({ integrations: [declaration] })
    expect(read.ignored).toEqual([])
    expect(read.integrations).toEqual([declaration])
  })

  it('is one built-in row of the library type, registered with the rest and kept across a restart', () => {
    expect(sqliteLibrarySource()).toEqual([{ builtIn: true, id: SQLITE_LIBRARY_ROW_ID, type: 'library', key: 'library', name: SQLITE_LIBRARY_NAME, installedAt: 0, library: SQLITE_LIBRARY, icon: SQLITE_LIBRARY_MARK }])
    expect(describeBuiltins({ modules: [] }).filter((row) => row.id === SQLITE_LIBRARY_ROW_ID)).toHaveLength(1)
    const userData = mkdtempSync(join(tmpdir(), 'orivon-integrations-'))
    const open = (): ReturnType<typeof createIntegrationsService> => createIntegrationsService({ userData, privateSession: false, log: () => {} })
    const first = open()
    seedBuiltins(first, { modules: [] })
    const row = first.entries().find((entry) => entry.id === SQLITE_LIBRARY_ROW_ID)
    expect(row).toMatchObject({ type: 'library', key: 'library', builtIn: true, state: 'on', name: SQLITE_LIBRARY_NAME })
    const second = open()
    seedBuiltins(second, { modules: [] })
    expect(second.entries().filter((entry) => entry.id === SQLITE_LIBRARY_ROW_ID)).toHaveLength(1)
  })
})
