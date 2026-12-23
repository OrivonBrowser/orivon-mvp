// Bundled against the shim by ./e2e-node-processes.test.ts into the fixture app's page script: it forks the app's
// /database.js, which opens a `node:sqlite` file in the app's files before and after Orivon restarts.

import { fork } from 'node:child_process'

async function run (phase: string): Promise<unknown> {
  const child = fork('/database.js', [phase], { silent: true })
  let stderr = ''
  child.stderr?.on('data', (chunk: unknown) => { stderr += String(chunk) })
  // The child is left running: at the restart it is stopped with its database open.
  return await new Promise((resolve, reject) => {
    child.once('message', resolve)
    child.once('exit', (code: number | null) => { reject(new Error(`the child exited ${String(code)} before it replied: ${stderr}`)) })
  })
}

;(globalThis as unknown as { nodeSqliteE2e: { run: (phase: string) => Promise<unknown> } }).nodeSqliteE2e = {
  run: async (phase) => { try { return await run(phase) } catch (error) { return { error: String((error as Error)?.stack ?? error) } } }
}
