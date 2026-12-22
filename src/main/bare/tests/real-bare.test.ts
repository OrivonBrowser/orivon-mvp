// Runs the real pinned Bare runtime on a two-file pack, through the same pack and start code a worker uses. Opt-in: set
// ORIVON_TEST_REAL_BARE=1. It skips, with the reason printed, when the pinned file is not in this checkout (a build fetches
// it); ORIVON_TEST_BARE_BINARY names another runtime to run it against.
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { startBareProcess, stopBareProcess } from '../bare-process.js'
import { preparePack } from '../pack.js'
import { resolveBareRuntime } from '../runtime-binary.js'
import { memoryPack } from './pack-fixtures.js'

vi.mock('electron', async () => {
  const { fileURLToPath } = await import('node:url')
  return { app: { isPackaged: false, getAppPath: () => fileURLToPath(new URL('../../../../', import.meta.url)) } }
})

const wanted = process.env['ORIVON_TEST_REAL_BARE'] === '1'
const override = process.env['ORIVON_TEST_BARE_BINARY'] ?? ''

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'orivon-real-bare-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

/** The runtime to run, or why there is none. */
async function runtimeToRun (): Promise<{ readonly path: string } | { readonly reason: string }> {
  if (override !== '') return existsSync(override) ? { path: override } : { reason: `no runtime at ORIVON_TEST_BARE_BINARY (${JSON.stringify(override)})` }
  const runtime = await resolveBareRuntime()
  return runtime.ok ? { path: runtime.path } : { reason: `the pinned runtime is not usable (${runtime.reason}): ${runtime.detail}` }
}

describe.skipIf(!wanted)('the real Bare runtime', () => {
  it('starts the entry of a two-file pack, carries bytes on Bare.IPC both ways, and exits when its end closes', async (context) => {
    const runtime = await runtimeToRun()
    if ('reason' in runtime) {
      console.info(`real Bare test skipped: ${runtime.reason}`)
      context.skip(runtime.reason)
      return
    }
    const pack = memoryPack({
      'main.js': "const echo = require('./echo.js')\nconsole.log('argv ' + JSON.stringify(Bare.argv.slice(2)))\necho(Bare.IPC)\n",
      'echo.js': "module.exports = (ipc) => { ipc.on('data', (data) => ipc.write(data)); ipc.on('end', () => Bare.exit(0)) }\n"
    })
    const prepared = await preparePack(pack.source, join(root, 'native'), { maxFiles: 10, maxBytes: 1_000_000 })
    if (!prepared.ok) throw new Error(prepared.message)
    const started = await startBareProcess({ runtimePath: runtime.path, cwd: prepared.dir, entry: join(prepared.dir, 'main.js'), args: ['x', 'y'], environment: { PATH: process.env['PATH'] } })
    if (!started.ok) throw new Error(started.message)
    const worker = started.process
    const out = new Promise<string>((resolve) => { worker.stdout.once('data', (chunk: Buffer) => { resolve(chunk.toString().trim()) }) })
    expect(await out).toBe('argv ["x","y"]')
    const echoed = new Promise<string>((resolve) => { worker.ipc.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    worker.ipc.write('over the real IPC')
    expect(await echoed).toBe('over the real IPC')
    expect(await stopBareProcess(worker, 3000)).toEqual({ code: 0, signal: null })
  })
})
