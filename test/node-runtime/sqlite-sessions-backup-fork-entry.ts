// Bundled against the shim by ./e2e-node-sqlite-sessions-backup.test.ts as the app's /sqlite-sessions-child.js: what a program counts
// on from `node:sqlite` beyond opening and querying a file (./sqlite-fork-entry.ts has that). `createSession`, `changeset`,
// `patchset` and `applyChangeset` into a second database, with a `filter` and a conflict callback; `backup` of a database into a
// file with its `progress` callback; a second connection to a file that is open; and `StatementSync`'s `iterate`, `columns` and
// `setReadBigInts`. Each step returns its own error rather than throwing, so a red test names the call that failed. A fork's
// bundle is an ES module that imports the engine's ready module first. Run under Node 24 itself, with `DIR` swapped for a folder
// of the host, this file gives the same answers to every case but the ones the spec marks Orivon's (a second connection to an open
// file with an earlier shim, a destination outside the app's files, and the number of times `progress` runs).

import '@orivon/shim/sqlite/ready.js'
import { mkdirSync, readFileSync, readdirSync } from 'fs'

declare const require: (id: string) => unknown
const { DatabaseSync, backup, constants } = require('node:sqlite') as typeof import('node:sqlite')

/** The folder of the app's files a database file is made in. */
const DIR = '/orivon/app/data'

/** What a refused call threw, as far as a program tells one failure from another. */
export interface Failure {
  readonly name: string
  readonly code: string | undefined
  readonly errcode: number | undefined
  readonly message: string
}

type Outcome<T> = T | { error: Failure }

function failureOf (error: unknown): Failure {
  const { name, code, errcode, message } = error as { name: string, code?: string, errcode?: number, message: string }
  return { name, code, errcode, message }
}

/** What `step` answered, or the failure it threw (or rejected with). */
async function attempt<T> (step: () => T | Promise<T>): Promise<Outcome<T>> {
  try {
    return await step()
  } catch (error) {
    return { error: failureOf(error) }
  }
}

function failed (step: () => unknown): { error: Failure } | { returned: true } {
  try {
    step()
    return { returned: true }
  } catch (error) {
    return { error: failureOf(error) }
  }
}

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

interface Item { id: number, name: string, qty: number }

/** A database in memory with two tables and the same rows, which every step starts from. */
function seeded (path: string): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(path)
  db.exec('create table items (id integer primary key, name text not null, qty integer not null); create table notes (id integer primary key, body text)')
  db.exec("insert into items values (1, 'apple', 3), (2, 'pear', 5), (3, 'plum', 7); insert into notes values (1, 'first')")
  return db
}

const itemsOf = (db: InstanceType<typeof DatabaseSync>): Item[] => (db.prepare('select id, name, qty from items order by id').all() as unknown as Item[]).map(({ id, name, qty }) => ({ id, name, qty }))
const notesOf = (db: InstanceType<typeof DatabaseSync>): unknown[] => db.prepare('select id, body from notes order by id').all().map((row) => ({ ...row }))

export interface SessionsResults {
  /** The changeset and the patchset of an insert, an update, a delete and a note: their class and bytes. */
  readonly made: Outcome<{
    changesetClass: string
    changesetBytes: number
    changesetHex: string
    patchsetClass: string
    patchsetBytes: number
    emptyBytes: number
    afterClose: { error: Failure } | { returned: true }
  }>
  /** The changeset applied to a second database that holds the starting rows. */
  readonly applied: Outcome<{ returned: boolean, items: Item[], notes: unknown[], sourceItems: Item[] }>
  /** The same changeset into a database that conflicts with it: what the callback was told and what each answer left. */
  readonly conflicts: Outcome<{
    omit: { returned: boolean, types: number[], items: Item[], notes: unknown[] }
    replace: { returned: boolean, types: number[], items: Item[], notes: unknown[] }
    abort: { returned: boolean, types: number[], items: Item[], notes: unknown[] }
    noCallback: { returned: boolean, items: Item[], notes: unknown[] }
    thrown: { error: Failure } | { returned: true }
    constants: Record<string, number>
  }>
  /** `filter` is asked the name of each table and keeps the changes of the ones it answers true for. */
  readonly filtered: Outcome<{ returned: boolean, asked: string[], items: Item[], notes: unknown[] }>
  readonly refused: Outcome<{ notBytes: { error: Failure } | { returned: true }, badFilter: { error: Failure } | { returned: true }, badConflict: { error: Failure } | { returned: true } }>
}

function sessions (): SessionsResults {
  return {
    made: outcome(() => {
      const source = seeded(':memory:')
      const session = source.createSession()
      const empty = session.changeset().length
      source.exec("insert into items values (4, 'fig', 11); update items set qty = qty + 10 where id = 1; delete from items where id = 2; insert into notes values (2, 'second')")
      const changeset = session.changeset()
      const patchset = session.patchset()
      session.close()
      const afterClose = failed(() => session.changeset())
      source.close()
      return { changesetClass: changeset.constructor.name, changesetBytes: changeset.length, changesetHex: hex(changeset), patchsetClass: patchset.constructor.name, patchsetBytes: patchset.length, emptyBytes: empty, afterClose }
    }),
    ...appliedAndConflicts()
  }
}

/** What `fn` answered, or the failure it threw, for a step that is not asynchronous. */
function outcome<T> (fn: () => T): Outcome<T> {
  try {
    return fn()
  } catch (error) {
    return { error: failureOf(error) }
  }
}

/** The change `sessions` makes, recorded on a database that holds the starting rows. */
function recordedChangeset (): { source: InstanceType<typeof DatabaseSync>, changeset: Uint8Array } {
  const source = seeded(':memory:')
  const session = source.createSession()
  source.exec("insert into items values (4, 'fig', 11); update items set qty = qty + 10 where id = 1; delete from items where id = 2; insert into notes values (2, 'second')")
  const changeset = session.changeset()
  session.close()
  return { source, changeset }
}

/** A database whose rows disagree with that change in three ways: row 1 was changed, row 2 is gone, and row 4 exists. */
function conflicting (): InstanceType<typeof DatabaseSync> {
  const target = seeded(':memory:')
  target.exec("update items set qty = 100 where id = 1; delete from items where id = 2; insert into items values (4, 'kiwi', 1)")
  return target
}

function appliedAndConflicts (): Pick<SessionsResults, 'applied' | 'conflicts' | 'filtered' | 'refused'> {
  const { changeset } = recordedChangeset()
  return {
    applied: outcome(() => {
      const { source, changeset: recorded } = recordedChangeset()
      const target = seeded(':memory:')
      const returned = target.applyChangeset(recorded)
      return { returned, items: itemsOf(target), notes: notesOf(target), sourceItems: itemsOf(source) }
    }),
    conflicts: outcome(() => {
      const run = (onConflict: ((type: number) => number) | undefined): { returned: boolean, types: number[], items: Item[], notes: unknown[] } => {
        const target = conflicting()
        const types: number[] = []
        const returned = target.applyChangeset(changeset, onConflict === undefined ? undefined : { onConflict: (type: number) => { types.push(type); return onConflict(type) } })
        return { returned, types, items: itemsOf(target), notes: notesOf(target) }
      }
      const withoutCallback = conflicting()
      const noCallbackReturned = withoutCallback.applyChangeset(changeset)
      return {
        omit: run(() => constants.SQLITE_CHANGESET_OMIT),
        replace: run((type) => type === constants.SQLITE_CHANGESET_DATA || type === constants.SQLITE_CHANGESET_CONFLICT ? constants.SQLITE_CHANGESET_REPLACE : constants.SQLITE_CHANGESET_OMIT),
        abort: run(() => constants.SQLITE_CHANGESET_ABORT),
        noCallback: { returned: noCallbackReturned, items: itemsOf(withoutCallback), notes: notesOf(withoutCallback) },
        thrown: failed(() => conflicting().applyChangeset(changeset, { onConflict: () => { throw new RangeError('from the callback') } })),
        constants: {
          omit: constants.SQLITE_CHANGESET_OMIT,
          replace: constants.SQLITE_CHANGESET_REPLACE,
          abort: constants.SQLITE_CHANGESET_ABORT,
          data: constants.SQLITE_CHANGESET_DATA,
          notFound: constants.SQLITE_CHANGESET_NOTFOUND,
          conflict: constants.SQLITE_CHANGESET_CONFLICT,
          constraint: (constants as Record<string, number>).SQLITE_CHANGESET_CONSTRAINT as number,
          foreignKey: (constants as Record<string, number>).SQLITE_CHANGESET_FOREIGN_KEY as number
        }
      }
    }),
    filtered: outcome(() => {
      const target = seeded(':memory:')
      const asked: string[] = []
      const returned = target.applyChangeset(changeset, { filter: (table: string) => { asked.push(table); return table === 'notes' } })
      return { returned, asked: asked.sort(), items: itemsOf(target), notes: notesOf(target) }
    }),
    refused: outcome(() => {
      const target = seeded(':memory:')
      return {
        notBytes: failed(() => target.applyChangeset('not bytes' as unknown as Uint8Array)),
        badFilter: failed(() => target.applyChangeset(changeset, { filter: 5 as unknown as () => boolean })),
        badConflict: failed(() => target.applyChangeset(changeset, { onConflict: 'later' as unknown as () => number }))
      }
    })
  }
}

export interface BackupResults {
  /** The database a backup copies: its file's page count and rows. */
  readonly source: { pages: number, rows: number, sum: number }
  /** `backup` into a file of the app's files with `rate` 2: the page count it resolves with, the first thing `progress` was told, and what the copy holds. */
  readonly copied: Outcome<{
    resolvedWithPages: boolean
    resolvedAtMostSource: boolean
    firstProgress: { totalPages: number, remainingPages: number } | undefined
    progressRan: boolean
    copy: { rows: number, sum: number, integrity: unknown, pages: number }
    afterBackup: { rows: number }
  }>
  /** A backup over a file that exists, and `backup` of `:memory:`. */
  readonly again: Outcome<{ rows: number, memoryRows: number }>
  /** The folder's files once the backups are done: no temporary file is left. */
  readonly files: string[]
  readonly refused: Outcome<{ noArguments: { error: Failure } | { returned: true }, notAPath: { error: Failure } | { returned: true }, badRate: { error: Failure } | { returned: true }, badProgress: { error: Failure } | { returned: true }, closed: { error: Failure } | { returned: true } }>
  /** Orivon's: a destination outside the app's files is refused, where Node writes it. */
  readonly outside: Outcome<Array<{ error: Failure } | { resolved: true }>>
}

const PAGE_SIZE = 4096

/** A database file in the folder with a few hundred rows over several pages. */
function filled (name: string): InstanceType<typeof DatabaseSync> {
  const db = new DatabaseSync(`${DIR}/${name}`)
  db.exec(`pragma page_size = ${String(PAGE_SIZE)}`)
  db.exec('create table rows (id integer primary key, body text not null)')
  const insert = db.prepare('insert into rows (body) values (?)')
  db.exec('begin')
  for (let i = 0; i < 120; i++) insert.run(`row ${String(i)} ${'z'.repeat(200)}`)
  db.exec('commit')
  return db
}

const countOf = (db: InstanceType<typeof DatabaseSync>): { rows: number, sum: number } => {
  const { n, s } = db.prepare('select count(*) as n, sum(id) as s from rows').get() as { n: number, s: number }
  return { rows: n, sum: s }
}

const pagesOf = (db: InstanceType<typeof DatabaseSync>): number => (db.prepare('pragma page_count').get() as { page_count: number }).page_count

async function backups (): Promise<BackupResults> {
  mkdirSync(DIR, { recursive: true })
  const db = filled('backup-source.sqlite3')
  const source = { pages: pagesOf(db), ...countOf(db) }
  const progress: Array<{ totalPages: number, remainingPages: number }> = []
  const copied = await attempt(async () => {
    const written = await backup(db, `${DIR}/backup-copy.sqlite3`, { rate: 2, progress: (info) => { progress.push({ totalPages: info.totalPages, remainingPages: info.remainingPages }) } })
    db.prepare('insert into rows (body) values (?)').run('written after the backup')
    const copy = new DatabaseSync(`${DIR}/backup-copy.sqlite3`, { readOnly: true })
    const held = { ...countOf(copy), integrity: { ...(copy.prepare('pragma integrity_check').get() as object) }, pages: pagesOf(copy) }
    copy.close()
    return {
      resolvedWithPages: written > 1,
      resolvedAtMostSource: written <= source.pages,
      firstProgress: progress[0],
      progressRan: progress.length > 0,
      copy: held,
      afterBackup: { rows: countOf(db).rows }
    }
  })
  const again = await attempt(async () => {
    await backup(db, `${DIR}/backup-copy.sqlite3`)
    const copy = new DatabaseSync(`${DIR}/backup-copy.sqlite3`, { readOnly: true })
    const rows = countOf(copy).rows
    copy.close()
    const memory = new DatabaseSync(':memory:')
    memory.exec('create table rows (id integer primary key, body text); insert into rows (body) values (\'only\')')
    await backup(memory, `${DIR}/backup-memory.sqlite3`)
    const fromMemory = new DatabaseSync(`${DIR}/backup-memory.sqlite3`, { readOnly: true })
    const memoryRows = countOf(fromMemory).rows
    fromMemory.close()
    return { rows, memoryRows }
  })
  /** A call whose arguments are wrong throws at the call, as Node's does, and no copy is made. */
  const refusedAtCall = (call: () => Promise<number>): { error: Failure } | { returned: true } => {
    try {
      void call().catch(() => undefined)
      return { returned: true }
    } catch (error) {
      return { error: failureOf(error) }
    }
  }
  const refused = await attempt(async () => {
    const closed = new DatabaseSync(':memory:')
    closed.close()
    return {
      noArguments: refusedAtCall((backup as unknown as () => Promise<number>)),
      notAPath: refusedAtCall(() => backup(db, 5 as unknown as string)),
      badRate: refusedAtCall(() => backup(db, `${DIR}/never.sqlite3`, { rate: 1.5 })),
      badProgress: refusedAtCall(() => backup(db, `${DIR}/never.sqlite3`, { progress: 'later' as unknown as () => void })),
      closed: refusedAtCall(() => backup(closed, `${DIR}/never.sqlite3`))
    }
  })
  const outside = await attempt(async () => await Promise.all(['../backup-escape.sqlite3', '/backup-escape.sqlite3'].map(async (path) => {
    try {
      await backup(db, path)
      return { resolved: true as const }
    } catch (error) {
      return { error: failureOf(error) }
    }
  })))
  db.close()
  return { source, copied, again, files: readdirSync(DIR).filter((name) => name.startsWith('backup-')).sort(), refused, outside }
}

export interface LockResults {
  /** A second connection to a file that is open: it reads the same rows, or with an earlier shim is refused with `database is locked`. */
  readonly second: Outcome<{ rows: number }>
  /** The first connection goes on working after the second was tried. */
  readonly first: Outcome<{ rows: number }>
  /** Once the first is closed, another connection opens the file and reads it. */
  readonly afterClose: Outcome<{ rows: number }>
}

function locks (): LockResults {
  const first = filled('lock-target.sqlite3')
  const second = outcome(() => {
    const other = new DatabaseSync(`${DIR}/lock-target.sqlite3`)
    const { rows } = countOf(other)
    other.close()
    return { rows }
  })
  const stillWorks = outcome(() => ({ rows: countOf(first).rows }))
  first.close()
  const afterClose = outcome(() => {
    const reopened = new DatabaseSync(`${DIR}/lock-target.sqlite3`)
    const { rows } = countOf(reopened)
    reopened.close()
    return { rows }
  })
  return { second, first: stillWorks, afterClose }
}

export interface StatementResults {
  readonly iterate: Outcome<{
    isIterator: boolean
    returnsItself: boolean
    rows: unknown[]
    rowPrototypeIsNull: boolean
    brokenOut: unknown
    usableAfterBreak: unknown
    noRows: unknown[]
    withNamed: unknown[]
  }>
  readonly columns: Outcome<{ columns: unknown[], insertColumns: unknown[], keysOfOne: string[] }>
  readonly bigInts: Outcome<{
    before: { type: string, value: unknown }
    after: { type: string, value: string }
    all: { type: string, value: string }
    iterated: { type: string, value: string }
    off: { type: string }
    tooBigAsNumber: { error: Failure } | { returned: true }
    tooBigAsBigInt: { type: string, value: string }
    notBoolean: { error: Failure } | { returned: true }
    run: { changes: { type: string, value: string }, lastInsertRowid: { type: string, value: string } }
  }>
}

const shown = (value: unknown): { type: string, value: string } => ({ type: typeof value, value: String(value) })

function statements (): StatementResults {
  return {
    iterate: outcome(() => {
      const db = seeded(':memory:')
      const select = db.prepare('select id, name from items where id > ? order by id')
      const iterator = select.iterate(1)
      const rows = [...select.iterate(1)].map((row) => ({ ...row }))
      let brokenOut: unknown
      for (const row of select.iterate(0)) {
        brokenOut = { ...row }
        break
      }
      const named = db.prepare('select id, name from items where qty >= :least order by id')
      return {
        isIterator: typeof iterator.next === 'function',
        returnsItself: iterator[Symbol.iterator]() === iterator,
        rows,
        rowPrototypeIsNull: Object.getPrototypeOf(rows.length > 0 ? select.iterate(1).next().value : {}) === null,
        brokenOut,
        usableAfterBreak: { ...(select.get(2) as object) },
        noRows: [...select.iterate(99)],
        withNamed: [...named.iterate({ least: 5 })].map((row) => ({ ...row }))
      }
    }),
    columns: outcome(() => {
      const db = seeded(':memory:')
      const select = db.prepare('select id, name as label, qty * 2 as doubled, 1 as one from items')
      const insert = db.prepare("insert into items (name, qty) values ('x', 1)")
      return {
        columns: select.columns().map((column) => ({ ...column })),
        insertColumns: insert.columns().map((column) => ({ ...column })),
        keysOfOne: Object.keys(select.columns()[0] ?? {})
      }
    }),
    bigInts: outcome(() => {
      const db = seeded(':memory:')
      db.exec('create table big (v integer); insert into big values (9223372036854775807)')
      const small = db.prepare('select id from items where id = 1')
      const before = small.get() as { id: unknown }
      small.setReadBigInts(true)
      const after = small.get() as { id: unknown }
      const all = small.all()[0] as { id: unknown }
      const iterated = small.iterate().next().value as { id: unknown }
      small.setReadBigInts(false)
      const off = small.get() as { id: unknown }
      const big = db.prepare('select v from big')
      const tooBigAsNumber = failed(() => big.get())
      big.setReadBigInts(true)
      const tooBigAsBigInt = big.get() as { v: unknown }
      const notBoolean = failed(() => small.setReadBigInts('yes' as unknown as boolean))
      const insert = db.prepare("insert into items (name, qty) values ('x', 1)")
      insert.setReadBigInts(true)
      const run = insert.run()
      return {
        before: { type: typeof before.id, value: before.id },
        after: shown(after.id),
        all: shown(all.id),
        iterated: shown(iterated.id),
        off: { type: typeof off.id },
        tooBigAsNumber,
        tooBigAsBigInt: shown(tooBigAsBigInt.v),
        notBoolean,
        run: { changes: shown(run.changes), lastInsertRowid: shown(run.lastInsertRowid) }
      }
    })
  }
}

export interface ChildResults {
  readonly sessions: SessionsResults
  readonly backups: Outcome<BackupResults>
  readonly locks: Outcome<LockResults>
  readonly statements: StatementResults
  /** The bytes the file of a backup starts with, from the child's own `fs`. */
  readonly copyStart: Outcome<string>
}

process.on('message', () => {
  void (async () => {
    const results: ChildResults = {
      sessions: sessions(),
      backups: await attempt(backups),
      locks: await attempt(locks),
      statements: statements(),
      copyStart: outcome(() => readFileSync(`${DIR}/backup-copy.sqlite3`).subarray(0, 15).toString('latin1'))
    }
    process.send?.(results)
  })()
})
