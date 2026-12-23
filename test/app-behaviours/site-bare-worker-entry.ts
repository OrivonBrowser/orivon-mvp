// The page of e2e-app-site-bare-worker.test.ts: it starts the site's own worker through `bare-sidecar`, as a Pear desktop
// app does, and exposes each case as a function on `window.siteBareE2e`.

import Sidecar from 'bare-sidecar'
import { Buffer } from 'buffer'
import { promises as fs } from 'fs'

interface Run {
  readonly ipc: string
  readonly output: string
  readonly ended: string
}

/** One start: `say` written to the worker's stream, which is then closed, and everything that came back until `close`. */
async function run (args: readonly string[], say = '', kill = false): Promise<Run> {
  const sidecar = new Sidecar('workers/main.js', args, { stdio: 'pipe' })
  const ipc: Buffer[] = []
  const output: Buffer[] = []
  const events: string[] = []
  sidecar.on('data', (data: Buffer) => {
    ipc.push(data)
    if (kill) sidecar.kill()
  })
  for (const stream of [sidecar.stdout, sidecar.stderr]) stream?.on('data', (data: Buffer) => { output.push(data) })
  sidecar.on('exit', (code: number | null, signal: string | null) => { events.push(`exit ${String(code)} ${String(signal)}`) })
  sidecar.on('error', (error: Error & { code?: string }) => { events.push(`error ${String(error.code)} ${error.message}`) })
  const closed = new Promise<void>((resolve) => { sidecar.once('close', () => { resolve() }) })
  if (say !== '') {
    if (kill) sidecar.write(say)
    else sidecar.end(say)
  }
  await closed
  return { ipc: Buffer.concat(ipc).toString(), output: Buffer.concat(output).toString(), ended: events.join(', ') }
}

;(globalThis as unknown as { siteBareE2e: unknown }).siteBareE2e = {
  run,
  isolated: (): boolean => globalThis.crossOriginIsolated,
  /** What a run of the same worker as a process of this computer comes to, for a site with no other permission than its files. */
  native: async (): Promise<string> => {
    const { bare } = (globalThis as unknown as { orivon: { bare: { run: (entry: string) => Promise<unknown> } } }).orivon
    return await bare.run('workers/main.js').then(() => 'ran', (error: { code?: string }) => String(error.code))
  },
  wrote: async (): Promise<string> => await fs.readFile('made.txt', 'utf8')
}
