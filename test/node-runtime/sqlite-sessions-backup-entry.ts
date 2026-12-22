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
  /** Why the page could not read the copy, or list the folder. */
  readonly readFailures?: readonly string[]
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
  const readFailures: string[] = []
  // The child's file calls share this origin's call budget, so a read right after them can be refused as `limit`: any page
  // that calls orivon.fs itself asks again, for 5 s at most here. Any other refusal fails at once.
  const whenAllowed = async <T>(call: () => Promise<T>): Promise<T> => {
    const until = Date.now() + 5000
    for (;;) {
      try { return await call() } catch (error) {
        if ((error as { code?: unknown }).code !== 'limit' || Date.now() >= until) throw error
        await new Promise((resolve) => { setTimeout(resolve, 100) })
      }
    }
  }
  const failed = <T>(call: string, instead: T) => (error: unknown): T => {
    readFailures.push(`${call}: ${String((error as { code?: unknown }).code)} ${(error as Error).message}`)
    return instead
  }
  const copy = await whenAllowed(async () => await orivon.fs.readFile('data/backup-copy.sqlite3')).catch(failed('readFile of the copy', new Uint8Array(0)))
  const dataFiles = await whenAllowed(async () => await orivon.fs.readdir('data')).catch(failed('readdir data', []))
  const escapeWritten = (await Promise.all(['backup-escape.sqlite3', 'data/backup-escape.sqlite3'].map(async (path) => await orivon.fs.stat(path).then(() => true, () => false)))).some(Boolean)
  child.kill()
  return { reply, copyStart: new TextDecoder().decode(copy.subarray(0, 15)), copyBytes: copy.length, dataFiles, escapeWritten, readFailures }
}

;(globalThis as unknown as { sqliteSessionsE2e: { run: () => Promise<SqliteSessionsResults> } }).sqliteSessionsE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
