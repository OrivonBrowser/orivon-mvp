// The page of e2e-app-site-program.test.ts: it runs the site's own program with `child_process.spawn` and `inPage`, and
// exposes each case as a function on `window.siteProgramE2e`.

import { spawn } from 'child_process'
import { Buffer } from 'buffer'
import { promises as fs } from 'fs'
import type { Duplex } from 'stream'

/** The file the program is given to read, at the path the app has for it. */
const GIVEN = '/orivon/app/data/script'

interface Hashes { readonly program: string, readonly script: string }

interface Run {
  readonly ipc: string
  readonly output: string
  readonly ended: string
}

/** The program as the stand-in reads it: `tool <file> <args...>`, its stream to the page at descriptor 3. */
function start (hashes: Hashes, args: readonly string[]): ReturnType<typeof spawn> {
  return spawn('/tool.wasm', [GIVEN, ...args], {
    argv0: 'tool',
    cwd: '/orivon/app',
    env: { HOME: '/orivon/app', PWD: '/orivon/app' },
    stdio: ['pipe', 'pipe', 'pipe', 'pipe'],
    inPage: { sha256: hashes.program, files: [{ path: GIVEN, url: '/data/script', sha256: hashes.script }] }
  } as Parameters<typeof spawn>[2])
}

/** One start: `say` written to descriptor 3, which is then closed, and everything that came back until `close`. */
async function run (hashes: Hashes, args: readonly string[], say = '', kill = false): Promise<Run> {
  const child = start(hashes, args)
  const channel = child.stdio[3] as Duplex
  const ipc: Buffer[] = []
  const output: Buffer[] = []
  const events: string[] = []
  channel.on('data', (data: Buffer) => {
    ipc.push(data)
    if (kill) child.kill()
  })
  channel.on('error', () => {})
  for (const stream of [child.stdout, child.stderr]) stream?.on('data', (data: Buffer) => { output.push(data) })
  child.on('exit', (code: number | null, signal: string | null) => { events.push(`exit ${String(code)} ${String(signal)}`) })
  child.on('error', (error: Error & { code?: string }) => { events.push(`error ${String(error.code)} ${error.message}`) })
  const closed = new Promise<void>((resolve) => { child.once('close', () => { events.push('close'); resolve() }) })
  if (say !== '') {
    if (kill) channel.write(say)
    else channel.end(say)
  }
  await closed
  return { ipc: Buffer.concat(ipc).toString(), output: Buffer.concat(output).toString(), ended: events.join(', ') }
}

let waiting: ReturnType<typeof spawn> | undefined

/** Starts a program that only waits, and resolves once it says so. */
async function hold (hashes: Hashes): Promise<string> {
  const child = start(hashes, ['wait'])
  waiting = child
  return await new Promise((resolve, reject) => {
    (child.stdio[3] as Duplex).once('data', (data: Buffer) => { resolve(data.toString()) })
    child.once('error', reject)
  })
}

async function release (): Promise<string> {
  const child = waiting as ReturnType<typeof spawn>
  const ended = new Promise<string>((resolve) => { child.once('exit', (code, signal) => { resolve(`exit ${String(code)} ${String(signal)}`) }) })
  child.kill()
  return await ended
}

;(globalThis as unknown as { siteProgramE2e: unknown }).siteProgramE2e = {
  run,
  hold,
  release,
  isolated: (): boolean => globalThis.crossOriginIsolated,
  wrote: async (): Promise<string> => await fs.readFile('made.txt', 'utf8')
}
