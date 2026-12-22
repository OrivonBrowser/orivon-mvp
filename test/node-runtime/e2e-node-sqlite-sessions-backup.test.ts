// What a Node program counts on from `node:sqlite` beyond opening and querying a file, in a forked child of a bundled app:
// `createSession` and the `changeset` and `patchset` it makes, `applyChangeset` into a second database with a `filter` and a
// conflict callback, `backup` of a database into a file in the app's files with its `progress` callback and the rows of the copy,
// a second connection to a file that is open, and `StatementSync`'s `iterate`, `columns` and `setReadBigInts`. One launch runs
// every case at an origin of its own, and the expected values are the answers Node 24 gives to the same code (the files sit in the
// app's files here and in a folder of their own there), but for the ones marked Orivon's.
//
// Run with `npm run test:e2e`, or directly:
//   node scripts/build/build-e2e.mjs && node scripts/run/run-headless.mjs npx vitest run --config test/vitest.e2e.config.ts test/node-runtime/e2e-node-sqlite-sessions-backup.test.ts
import { afterAll, beforeAll, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import type { ElectronApplication } from 'playwright'
import { assertNoElectronSurvivors, launchElectron } from '../support/launch-electron.mjs'
import { evaluateRetrying, HERMETIC_RESOLVER } from '../support/smoke-helpers.mjs'
import { closeElectronApp, navigateToFixture, waitForPageGlobal } from '../support/e2e-helpers.js'
import { bundleForApp, serveApp } from './pinned-app.js'
import type { SqliteSessionsResults } from './sqlite-sessions-backup-entry.js'
import type { Manifest } from '../../src/contracts/index.js'

let app: ElectronApplication | undefined
let results: SqliteSessionsResults
let detail = ''

beforeAll(async () => {
  app = await launchElectron({ appPath: '.', args: [HERMETIC_RESOLVER] })
  const origin = 'https://node-sqlite-sessions-e2e.orivon.test'
  const title = 'node sqlite sessions fixture'
  const manifest: Manifest = {
    orivonApiVersion: 0,
    id: 'app.orivon.node-sqlite-sessions-e2e',
    name: 'node:sqlite sessions e2e fixture',
    version: '1.0.0',
    entry: 'index.html',
    assets: ['page.js', 'sqlite-sessions-child.js', 'sqlite3.wasm'],
    crossOriginIsolated: true,
    capabilities: { fs: { quotaBytes: 8_388_608 } }
  }
  const html = `<!doctype html><html><head><title>${title}</title><script src="/page.js"></script></head><body><h1>${title}</h1></body></html>`
  const wasm = readFileSync(createRequire(import.meta.url).resolve('@sqlite.org/sqlite-wasm/sqlite3.wasm'))
  const served = await serveApp(app, origin, manifest, 'fs', {
    '/index.html': new TextEncoder().encode(html),
    '/page.js': await bundleForApp(fileURLToPath(new URL('./sqlite-sessions-backup-entry.ts', import.meta.url))),
    '/sqlite-sessions-child.js': await bundleForApp(fileURLToPath(new URL('./sqlite-sessions-backup-fork-entry.ts', import.meta.url)), 'esm'),
    '/sqlite3.wasm': new Uint8Array(wasm)
  })
  expect(served, 'the node:sqlite fixture is granted fs and registered for serving').toEqual({ granted: true, registered: true })
  const view = await navigateToFixture(app, `${origin}/`, title)
  await waitForPageGlobal(view, 'sqliteSessionsE2e')
  results = await evaluateRetrying(view, async () => await (globalThis as unknown as { sqliteSessionsE2e?: { run: () => Promise<unknown> } }).sqliteSessionsE2e?.run(), 120_000) as SqliteSessionsResults
  detail = JSON.stringify(results)
}, 300_000)

// Closing takes longer than the default hook time on a loaded runner.
afterAll(async () => {
  if (app !== undefined) await closeElectronApp(app)
  expect(await assertNoElectronSurvivors()).toEqual([])
}, 60_000)

/** Whether the installed shim lets several connections share a file: its support table says so of `DatabaseSync`. */
function sharesAFile (): boolean {
  const path = createRequire(import.meta.url).resolve('@orivon/shim/support.json')
  const table = JSON.parse(readFileSync(path, 'utf8')) as { modules: Array<{ runtime: string, name: string, rows: Array<{ note: string, members: string[] }> }> }
  const row = table.modules.find((entry) => entry.runtime === 'node' && entry.name === 'node:sqlite')?.rows.find((entry) => entry.members.includes('DatabaseSync'))
  if (row === undefined) throw new Error('the shim\'s support table has no row for DatabaseSync')
  return row.note.includes('Several connections')
}

const apple = { id: 1, name: 'apple', qty: 3 }
const pear = { id: 2, name: 'pear', qty: 5 }
const plum = { id: 3, name: 'plum', qty: 7 }
const first = { id: 1, body: 'first' }
const second = { id: 2, body: 'second' }

it('[app:node-sqlite-sessions-changesets-backup-locking-and-statements] node:sqlite in a forked child: createSession records an insert, an update, a delete and a note as a changeset and a patchset of Node\'s bytes (a Uint8Array, empty before any change, refused once the session is closed), and applyChangeset into a second database replays them and answers true; with a conflicting database the onConflict callback is told SQLITE_CHANGESET_DATA, NOTFOUND and CONFLICT in turn and what it answers decides (OMIT leaves the row, REPLACE writes the change, ABORT answers false and undoes the whole changeset, no callback is ABORT, an exception in the callback is the call\'s), filter is asked each table\'s name and keeps the changes of the tables it answers true for, and bad arguments fail ERR_INVALID_ARG_TYPE; backup(db, path) of a database in the app\'s files resolves after a complete SQLite file is there, with progress told the first step\'s page counts (Orivon calls it once, Node after each step), the copy holding every row and passing its integrity check, a write after the call not in it, a file replaced whole and a database in memory copied, no temporary file left, bad arguments thrown at the call as ERR_INVALID_ARG_TYPE and a closed database as ERR_INVALID_STATE, and a path outside the app\'s files refused (Node writes it); a second DatabaseSync on a file this thread has open reads the same rows as Node\'s does, or with an earlier shim throws database is locked, the first goes on working, and the file opens again once the first is closed; and StatementSync iterate gives rows as null-prototype objects from an iterator that is its own iterable and leaves the statement usable after a break, columns names the column, database, name, table and declared type of each result column, and setReadBigInts makes get, all, iterate and run answer bigints, refuses a non-boolean and is what lets a 64-bit integer be read', () => {
  expect(results.error, detail).toBeUndefined()
  const child = results.reply
  expect(child, detail).toBeDefined()
  const { sessions } = child!
  // The bytes are Node 24.11.1's: SQLite writes the same changeset and patchset in 3.50.4 and in 3.53.4.
  expect(sessions.made, detail).toEqual({
    changesetClass: 'Uint8Array',
    changesetBytes: 123,
    changesetHex: '54030100006974656d7300170001000000000000000100010000000000000003000001000000000000000d09000100000000000000020304706561720100000000000000051200010000000000000004030366696701000000000000000b540201006e6f74657300120001000000000000000203067365636f6e64',
    patchsetClass: 'Uint8Array',
    patchsetBytes: 97,
    emptyBytes: 0,
    afterClose: { error: { name: 'Error', code: 'ERR_INVALID_STATE', message: 'session is not open' } }
  })
  const fig = { id: 4, name: 'fig', qty: 11 }
  const kiwi = { id: 4, name: 'kiwi', qty: 1 }
  const apple13 = { id: 1, name: 'apple', qty: 13 }
  const apple100 = { id: 1, name: 'apple', qty: 100 }
  expect(sessions.applied, detail).toEqual({ returned: true, items: [apple13, plum, fig], notes: [first, second], sourceItems: [apple13, plum, fig] })
  // The target differs from the change three ways: row 1 was changed (DATA), row 2 is gone (NOTFOUND) and row 4 exists (CONFLICT).
  expect(sessions.conflicts, detail).toEqual({
    omit: { returned: true, types: [1, 2, 3], items: [apple100, plum, kiwi], notes: [first, second] },
    replace: { returned: true, types: [1, 2, 3], items: [apple13, plum, fig], notes: [first, second] },
    abort: { returned: false, types: [1], items: [apple100, plum, kiwi], notes: [first] },
    noCallback: { returned: false, items: [apple100, plum, kiwi], notes: [first] },
    thrown: { error: { name: 'RangeError', message: 'from the callback' } },
    constants: { omit: 0, replace: 1, abort: 2, data: 1, notFound: 2, conflict: 3, constraint: 4, foreignKey: 5 }
  })
  expect(sessions.filtered, detail).toEqual({ returned: true, asked: ['items', 'notes'], items: [apple, pear, plum], notes: [first, second] })
  expect(sessions.refused, detail).toEqual({
    notBytes: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "changeset" argument must be a Uint8Array.' } },
    badFilter: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.filter" argument must be a function.' } },
    badConflict: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.onConflict" argument must be a function.' } }
  })

  const backups = child!.backups
  expect(backups, detail).not.toHaveProperty('error')
  // 120 rows of 200 bytes in 4 KiB pages: nine pages. With `rate` 2 Node's first step leaves seven.
  expect((backups as { source: unknown }).source, detail).toEqual({ pages: 9, rows: 120, sum: 7260 })
  expect((backups as { copied: unknown }).copied, detail).toEqual({
    resolvedWithPages: true,
    resolvedAtMostSource: true,
    firstProgress: { totalPages: 9, remainingPages: 7 },
    progressRan: true,
    copy: { rows: 120, sum: 7260, integrity: { integrity_check: 'ok' }, pages: 9 },
    afterBackup: { rows: 121 }
  })
  expect((backups as { again: unknown }).again, detail).toEqual({ rows: 121, memoryRows: 1 })
  expect((backups as { files: unknown }).files, detail).toEqual(['backup-copy.sqlite3', 'backup-memory.sqlite3', 'backup-source.sqlite3'])
  expect((backups as { refused: unknown }).refused, detail).toEqual({
    noArguments: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "sourceDb" argument must be an object.' } },
    notAPath: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "path" argument must be a string, Uint8Array, or URL without null bytes.' } },
    badRate: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.rate" argument must be an integer.' } },
    badProgress: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "options.progress" argument must be a function.' } },
    closed: { error: { name: 'Error', code: 'ERR_INVALID_STATE', message: 'database is not open' } }
  })
  expect(results.copyStart, detail).toBe('SQLite format 3')
  expect(results.copyBytes, detail).toBeGreaterThan(4096)
  expect(results.dataFiles, detail).toEqual(expect.arrayContaining(['backup-copy.sqlite3']))
  expect(child!.copyStart, detail).toBe('SQLite format 3')
  // Orivon's: a destination outside the app's files is refused (Node writes the path it is given, or fails as the host's folder does).
  expect((backups as { outside: unknown }).outside, detail).toEqual([
    { error: { name: 'Error', code: 'ERR_SQLITE_ERROR', errcode: 14, message: 'unable to open database file' } },
    { error: { name: 'Error', code: 'ERR_SQLITE_ERROR', errcode: 14, message: 'unable to open database file' } }
  ])
  expect(results.escapeWritten, detail).toBe(false)

  // As in Node, a second connection to a file this thread has open reads the same rows; a shim with one connection a file refuses it.
  expect(child!.locks, detail).toEqual({
    second: sharesAFile()
      ? { rows: 120 }
      : { error: { name: 'Error', code: 'ERR_SQLITE_ERROR', errcode: 5, message: 'database is locked' } },
    first: { rows: 120 },
    afterClose: { rows: 120 }
  })

  expect(child!.statements, detail).toEqual({
    iterate: {
      isIterator: true,
      returnsItself: true,
      rows: [{ id: 2, name: 'pear' }, { id: 3, name: 'plum' }],
      rowPrototypeIsNull: true,
      brokenOut: { id: 1, name: 'apple' },
      usableAfterBreak: { id: 3, name: 'plum' },
      noRows: [],
      withNamed: [{ id: 2, name: 'pear' }, { id: 3, name: 'plum' }]
    },
    columns: {
      columns: [
        { column: 'id', database: 'main', name: 'id', table: 'items', type: 'INTEGER' },
        { column: 'name', database: 'main', name: 'label', table: 'items', type: 'TEXT' },
        { column: null, database: null, name: 'doubled', table: null, type: null },
        { column: null, database: null, name: 'one', table: null, type: null }
      ],
      insertColumns: [],
      keysOfOne: ['column', 'database', 'name', 'table', 'type']
    },
    bigInts: {
      before: { type: 'number', value: 1 },
      after: { type: 'bigint', value: '1' },
      all: { type: 'bigint', value: '1' },
      iterated: { type: 'bigint', value: '1' },
      off: { type: 'number' },
      tooBigAsNumber: { error: { name: 'RangeError', code: 'ERR_OUT_OF_RANGE', message: 'Value is too large to be represented as a JavaScript number: 9223372036854775807' } },
      tooBigAsBigInt: { type: 'bigint', value: '9223372036854775807' },
      notBoolean: { error: { name: 'TypeError', code: 'ERR_INVALID_ARG_TYPE', message: 'The "readBigInts" argument must be a boolean.' } },
      run: { changes: { type: 'bigint', value: '1' }, lastInsertRowid: { type: 'bigint', value: '4' } }
    }
  })
})
