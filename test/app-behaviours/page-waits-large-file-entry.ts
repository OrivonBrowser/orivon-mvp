// The page of e2e-app-page-waits-large-file.test.ts, whose code names `Atomics.wait`: a program and a thread it starts
// each write a file past what the page's own synchronous calls carry.

import { spawn } from 'child_process'
import { createHash } from 'crypto'
import { promises as fs } from 'fs'
import { Worker } from 'worker_threads'

/** What makes this a page that may wait on its threads. */
const nap = (ms: number): string => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/** `dd` of the site's own toybox, run in the page: `count` blocks of zeros. */
async function program (sha256: string, count: number): Promise<string> {
  const child = spawn('/toybox.wasm', ['if=/dev/zero', 'of=/orivon/app/by-program', 'bs=65536', `count=${String(count)}`], {
    argv0: 'dd', cwd: '/orivon/app', env: { PWD: '/orivon/app' }, stdio: ['ignore', 'pipe', 'pipe'], inPage: { sha256 }
  } as Parameters<typeof spawn>[2])
  let said = ''
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (data: Uint8Array) => { said += String(data) })
  const code = await new Promise<number | null>((resolve, reject) => { child.once('close', resolve); child.once('error', reject) })
  return code === 0 ? 'written' : `exit ${String(code)}: ${said}`
}

/** A thread that writes `count` blocks, each full of its own number, the later ones first asked for while the page waits. */
async function thread (count: number): Promise<string> {
  const worker = new Worker('/thread.js', { workerData: { count } })
  const said = new Promise<string>((resolve, reject) => { worker.once('message', resolve); worker.once('error', reject) })
  nap(20)
  const answer = await said
  await worker.terminate()
  return answer
}

;(globalThis as unknown as { largeFileE2e: unknown }).largeFileE2e = {
  program,
  thread,
  sizeAndHash: async (path: string): Promise<readonly [number, string]> => {
    const bytes = await fs.readFile(path)
    return [bytes.length, createHash('sha256').update(bytes).digest('hex')]
  }
}
