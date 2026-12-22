// Bundled against the shim by ./e2e-node-sqlite-sessions-backup.test.ts into the fixture app's page script: it forks the app's
// /sqlite-sessions-child.js, which runs ./sqlite-sessions-backup-fork-entry.ts, and reads what its backups left in the app's files.

import { fork } from 'child_process'
import type { ChildResults } from './sqlite-sessions-backup-fork-entry.js'

export interface SqliteSessionsResults {
  readonly reply?: ChildResults
  /** The start of the file `backup` wrote, and its length, read by the page through `orivon.fs`. */
  readonly copyStart?: string
  readonly copyBytes?: number
  /** The names in the app's `data` folder when the child is done. */
  readonly dataFiles?: readonly string[]
  /** Whether a path outside the app's files, which `backup` was asked to write, exists in the app's files. */
  readonly escapeWritten?: boolean
  readonly error?: string
}

async function run (): Promise<SqliteSessionsResults> {
  const child = fork('/sqlite-sessions-child.js', [], { silent: true })
  let stderr = ''
  child.stderr?.on('data', (chunk: { toString: () => string }) => { stderr += chunk.toString() })
  const reply = await new Promise<ChildResults>((resolve, reject) => {
    child.once('message', (message) => { resolve(message as ChildResults) })
    child.once('exit', (code: number | null) => { reject(new Error(`the child exited ${String(code)} before it replied: ${stderr}`)) })
    child.send({ go: true })
  })
  const orivon = (window as unknown as { orivon: { fs: { readFile: (path: string) => Promise<Uint8Array>, readdir: (path: string) => Promise<readonly string[]>, stat: (path: string) => Promise<unknown> } } }).orivon
  const copy = await orivon.fs.readFile('data/backup-copy.sqlite3').catch(() => new Uint8Array(0))
  const dataFiles = await orivon.fs.readdir('data').catch(() => [])
  const escapeWritten = (await Promise.all(['backup-escape.sqlite3', 'data/backup-escape.sqlite3'].map(async (path) => await orivon.fs.stat(path).then(() => true, () => false)))).some(Boolean)
  child.kill()
  return { reply, copyStart: new TextDecoder().decode(copy.subarray(0, 15)), copyBytes: copy.length, dataFiles, escapeWritten }
}

;(globalThis as unknown as { sqliteSessionsE2e: { run: () => Promise<SqliteSessionsResults> } }).sqliteSessionsE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
