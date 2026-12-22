// Bundled against the shim by ./e2e-sqlite.test.ts into the fixture app's page
// script: it forks the app's /sqlite-child.js, which opens a database file, and
// reads what that left in the app's files.

import { fork } from 'child_process'

export interface SqliteResults {
  readonly reply?: unknown
  readonly fileStart?: string
  readonly fileBytes?: number
  readonly journalLeft?: boolean
  readonly copyStart?: string
  readonly dataFiles?: readonly string[]
  /** Why the page could not read the copy, or list the folder. */
  readonly readFailures?: readonly string[]
  readonly pageMemoryRefusal?: { name?: string, message?: string } | undefined
  readonly error?: string
}

async function run (): Promise<SqliteResults> {
  const child = fork('/sqlite-child.js', [], { silent: true })
  let stderr = ''
  child.stderr?.on('data', (chunk: { toString: () => string }) => { stderr += chunk.toString() })
  const reply = await new Promise((resolve, reject) => {
    child.once('message', resolve)
    child.once('exit', (code: number | null) => reject(new Error(`the child exited ${String(code)} before it replied: ${stderr}`)))
    child.send({ go: true })
  })
  const orivon = (window as unknown as { orivon: { fs: { readFile: (path: string) => Promise<Uint8Array>, stat: (path: string) => Promise<unknown>, readdir: (path: string) => Promise<readonly string[]> } } }).orivon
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
  const file = await whenAllowed(async () => await orivon.fs.readFile('data/scrollback.sqlite3'))
  const journalLeft = await whenAllowed(async () => await orivon.fs.stat('data/scrollback.sqlite3-journal')).then(() => true, () => false)
  const readFailures: string[] = []
  const failed = <T>(call: string, instead: T) => (error: unknown): T => {
    readFailures.push(`${call}: ${String((error as { code?: unknown }).code)} ${(error as Error).message}`)
    return instead
  }
  const copy = await whenAllowed(async () => await orivon.fs.readFile('data/functions-copy.sqlite3')).catch(failed('readFile of the copy', new Uint8Array(0)))
  const dataFiles = await whenAllowed(async () => await orivon.fs.readdir('data')).catch(failed('readdir data', []))
  child.kill()
  return { reply, fileStart: new TextDecoder().decode(file.subarray(0, 15)), fileBytes: file.length, journalLeft, copyStart: new TextDecoder().decode(copy.subarray(0, 15)), dataFiles, readFailures }
}

;(globalThis as unknown as { sqliteE2e: { run: () => Promise<SqliteResults> } }).sqliteE2e = {
  run: async () => { try { return await run() } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
