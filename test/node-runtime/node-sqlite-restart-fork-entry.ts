// The app's /database.js for ./node-sqlite-restart-entry.ts. `before` writes rows through two connections and ends with a
// transaction open; `after`, in the next run of Orivon, reads the file.

import '@orivon/shim/sqlite/ready.js'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'

const FILE = 'data/notes.sqlite3'
const rows = (db: DatabaseSync): unknown[] => db.prepare('select body from notes order by id').all().map((row) => (row as { body: string }).body)
const thrownBy = (run: () => unknown): unknown => {
  try {
    run()
    return 'ran'
  } catch (error) {
    const thrown = error as Error & { code?: string, errcode?: number }
    return { code: thrown.code, errcode: thrown.errcode, message: thrown.message }
  }
}

/** Two connections on one file while the first holds a write transaction, on a file of its own. */
function twoConnections (): unknown {
  const holder = new DatabaseSync('data/locked.sqlite3')
  holder.exec("create table notes (id integer primary key, body text); insert into notes (body) values ('committed')")
  const beside = new DatabaseSync('data/locked.sqlite3')
  holder.exec("begin; insert into notes (body) values ('held by the first')")
  const whileHeld = { sees: rows(beside), write: thrownBy(() => { beside.exec("insert into notes (body) values ('refused')") }) }
  holder.exec('rollback')
  const afterRollback = rows(holder)
  beside.exec("insert into notes (body) values ('written by the second once free')")
  const then = rows(holder)
  holder.close()
  beside.close()
  return { whileHeld, afterRollback, then }
}

function before (): unknown {
  mkdirSync('data', { recursive: true })
  const first = new DatabaseSync(FILE)
  first.exec('create table notes (id integer primary key, body text)')
  first.prepare('insert into notes (body) values (?)').run('from the first connection')

  const otherFile = new DatabaseSync('data/other.sqlite3')
  otherFile.exec("create table marks (body text); insert into marks values ('a second file, open beside the first')")
  const beside = { notes: rows(first), marks: otherFile.prepare('select body from marks').all().map((row) => (row as { body: string }).body) }
  otherFile.close()

  first.close()

  const second = new DatabaseSync(FILE)
  const seenBySecond = rows(second)
  second.prepare('insert into notes (body) values (?)').run('from the second connection')
  second.exec("begin; insert into notes (body) values ('never committed')")
  const header = readFileSync(FILE).subarray(0, 15).toString()
  return { beside, locking: twoConnections(), seenBySecond, inTransaction: rows(second), header, size: statSync(FILE).size > 0 }
}

function after (): unknown {
  const db = new DatabaseSync(FILE)
  const found = rows(db)
  const check = (db.prepare('pragma integrity_check').get() as { integrity_check: string }).integrity_check
  db.prepare('insert into notes (body) values (?)').run('after the restart')
  const then = rows(db)
  db.close()
  return { found, check, then }
}

process.on('message', () => {})
try {
  process.send?.(process.argv[2] === 'before' ? before() : after())
} catch (error) {
  process.send?.({ error: String((error as Error).stack ?? error) })
}
