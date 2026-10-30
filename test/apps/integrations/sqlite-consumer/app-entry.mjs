// The page script of a port that carries SQLite the way the shim's bundler plugin sets it up: the ready module first, then
// `node:sqlite`. It opens a database in the engine's memory, asks it a question, hashes the `sqlite3.wasm` it can fetch beside the
// bundle and reports both in the page title. Bundled by the spec against the shim; it imports nothing of its own.
const fail = (error) => { document.title = 'sqlite failed ' + error }

import('orivon-node-shim/sqlite-ready').then(async () => {
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(':memory:')
  db.exec('create table parts (n integer); insert into parts values (1), (1), (40)')
  const total = db.prepare('select sum(n) as total from parts').get().total
  db.close()
  const bytes = await (await fetch(new URL('sqlite3.wasm', import.meta.url))).arrayBuffer()
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map((byte) => byte.toString(16).padStart(2, '0')).join('')
  document.title = 'sqlite ok ' + total + ' ' + digest
}).catch(fail)
