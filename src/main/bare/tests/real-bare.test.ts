// Runs the real Bare runtime on a two-file pack, through the same pack and start code a worker uses. Opt-in: set
// ORIVON_TEST_REAL_BARE=1, and ORIVON_TEST_BARE_BINARY to the runtime's path while the pinned one is not part of the build.
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { startBareProcess, stopBareProcess } from '../bare-process.js'
import { preparePack } from '../pack.js'
import { memoryPack } from './pack-fixtures.js'

const binary = process.env['ORIVON_TEST_BARE_BINARY'] ?? ''
const wanted = process.env['ORIVON_TEST_REAL_BARE'] === '1'
const present = binary !== '' && existsSync(binary)
if (!wanted) console.info('real Bare test skipped: ORIVON_TEST_REAL_BARE is not 1')
else if (!present) console.info(`real Bare test skipped: no runtime at ORIVON_TEST_BARE_BINARY (${JSON.stringify(binary)})`)

let root: string
beforeEach(async () => { root = await mkdtemp(join(tmpdir(), 'orivon-real-bare-')) })
afterEach(async () => { await rm(root, { recursive: true, force: true }) })

describe.skipIf(!wanted || !present)('the real Bare runtime', () => {
  it('starts the entry of a two-file pack, carries bytes on Bare.IPC both ways, and exits when its end closes', async () => {
    const pack = memoryPack({
      'main.js': "const echo = require('./echo.js')\nconsole.log('argv ' + JSON.stringify(Bare.argv.slice(2)))\necho(Bare.IPC)\n",
      'echo.js': "module.exports = (ipc) => { ipc.on('data', (data) => ipc.write(data)); ipc.on('end', () => Bare.exit(0)) }\n"
    })
    const prepared = await preparePack(pack.source, join(root, 'native'), { maxFiles: 10, maxBytes: 1_000_000 })
    if (!prepared.ok) throw new Error(prepared.message)
    const started = await startBareProcess({ runtimePath: binary, cwd: prepared.dir, entry: join(prepared.dir, 'main.js'), args: ['x', 'y'], environment: { PATH: process.env['PATH'] } })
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
