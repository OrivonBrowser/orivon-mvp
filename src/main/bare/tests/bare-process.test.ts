import { readFileSync } from 'node:fs'
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { descendantsOf, endTree, minimalEnvironment, startBareProcess, stopBareProcess } from '../bare-process.js'
import type { StartedProcess } from '../bare-process.js'
import { ECHO_WORKER, STUBBORN_WORKER } from './pack-fixtures.js'

let dir: string
const started: StartedProcess[] = []
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'orivon-bare-process-')) })
afterEach(async () => {
  for (const worker of started.splice(0)) if (worker.pid !== undefined) await endTree(worker.pid)
  await rm(dir, { recursive: true, force: true })
})

async function start (script: string, args: string[] = [], environment: NodeJS.ProcessEnv = { PATH: process.env['PATH'] }): Promise<StartedProcess> {
  await writeFile(join(dir, 'worker.cjs'), script)
  const result = await startBareProcess({ runtimePath: process.execPath, cwd: dir, entry: join(dir, 'worker.cjs'), args, environment })
  if (!result.ok) throw new Error(result.message)
  started.push(result.process)
  return result.process
}

const firstLine = async (worker: StartedProcess): Promise<string> => await new Promise((resolve) => {
  let text = ''
  worker.stdout.on('data', (chunk: Buffer) => {
    text += chunk.toString()
    if (text.includes('\n')) resolve(text.split('\n')[0] ?? '')
  })
})

/** Whether `pid` still runs. A killed process its new parent has not collected yet (a container's first process may never do it) still answers a signal: on Linux its state, `Z`, says it has ended. */
const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
  } catch {
    return false
  }
  if (process.platform !== 'linux') return true
  try {
    return !/^\d+ \(.*\) Z /s.test(readFileSync(`/proc/${String(pid)}/stat`, 'utf8'))
  } catch {
    return false
  }
}

describe('minimalEnvironment', () => {
  const polluted = {
    PATH: '/usr/bin', HOME: '/home/p', USER: 'p', LANG: 'en_US.UTF-8', LC_ALL: 'C', LC_TIME: 'en_GB', TZ: 'UTC', TMPDIR: '/tmp',
    ELECTRON_RUN_AS_NODE: '1', ELECTRON_ENABLE_LOGGING: '1', NODE_OPTIONS: '--inspect', NODE_ENV: 'production', ORIVON_TEST_X: '1',
    HTTP_PROXY: 'http://p', https_proxy: 'http://p', ALL_PROXY: 'socks5://p', NO_PROXY: 'x', SECRET_TOKEN: 'abc', DISPLAY: ':0'
  }

  it('keeps what a program needs to find its files, its user and its language, and nothing of Orivon\'s own', () => {
    expect(minimalEnvironment(polluted, 'linux')).toEqual({ PATH: '/usr/bin', HOME: '/home/p', USER: 'p', LANG: 'en_US.UTF-8', LC_ALL: 'C', LC_TIME: 'en_GB', TZ: 'UTC', TMPDIR: '/tmp' })
  })

  it('keeps the names Windows programs need, matched without case, and still no switch or proxy', () => {
    const env = minimalEnvironment({ Path: 'C:\\x', SystemRoot: 'C:\\Windows', userprofile: 'C:\\Users\\p', TEMP: 'C:\\t', ELECTRON_RUN_AS_NODE: '1', HTTPS_PROXY: 'p', COMPUTERNAME: 'pc' }, 'win32')
    expect(env).toEqual({ Path: 'C:\\x', SystemRoot: 'C:\\Windows', userprofile: 'C:\\Users\\p', TEMP: 'C:\\t' })
  })
})

/** What Node gives every process it starts on Windows, whatever environment it was asked for. */
const ADDED_ON_WINDOWS = ['HOMEDRIVE', 'HOMEPATH', 'LOGONSERVER', 'SYSTEMDRIVE', 'SYSTEMROOT', 'TEMP', 'USERDOMAIN', 'USERNAME', 'USERPROFILE', 'WINDIR']

describe('startBareProcess', () => {
  it('starts the entry in the pack folder with the arguments after it, and an environment that holds only what is kept', async () => {
    const worker = await start(ECHO_WORKER, ['one', 'two'], { PATH: '/usr/bin', HOME: '/h', ELECTRON_RUN_AS_NODE: '1', HTTPS_PROXY: 'http://p' })
    const line = JSON.parse(await firstLine(worker)) as { argv: string[], cwd: string, env: string[] }
    expect(line.argv).toEqual(['one', 'two'])
    expect(line.cwd).toBe(await realpath(dir))
    if (process.platform === 'win32') expect(line.env.filter((name) => !ADDED_ON_WINDOWS.includes(name.toUpperCase()))).toEqual(['PATH'])
    else expect(line.env).toEqual(['HOME', 'PATH'])
  })

  it('carries bytes both ways on file descriptor 3, half-closes it, and says how the process ended', async () => {
    const worker = await start(ECHO_WORKER)
    const echoed = new Promise<string>((resolve) => { worker.ipc.once('data', (chunk: Buffer) => { resolve(chunk.toString()) }) })
    worker.ipc.write('hello')
    expect(await echoed).toBe('hello')
    worker.ipc.end()
    expect(await worker.exited).toEqual({ code: 0, signal: null })
  })

  it('refuses a runtime that does not exist, with the system\'s reason', async () => {
    const result = await startBareProcess({ runtimePath: join(dir, 'missing-runtime'), cwd: dir, entry: join(dir, 'x.js'), args: [] })
    expect(result).toEqual({ ok: false, message: expect.stringContaining('ENOENT') })
  })

  it('does not let a stream error reach the process as an uncaught exception', async () => {
    const worker = await start('process.exit(0)')
    await worker.exited
    expect(() => worker.stdin.write('late')).not.toThrow()
    await new Promise((resolve) => setTimeout(resolve, 50))
  })
})

describe('stopBareProcess', () => {
  it('ends the IPC stream first and lets a worker that listens exit by itself, with no kill', async () => {
    const worker = await start(ECHO_WORKER)
    await firstLine(worker)
    const before = Date.now()
    expect(await stopBareProcess(worker, 5000)).toEqual({ code: 0, signal: null })
    expect(Date.now() - before).toBeLessThan(4000)
  })

  it('kills the process, and every process below it, once the grace time has passed', async () => {
    const worker = await start(STUBBORN_WORKER)
    const grandchild = Number((await firstLine(worker)).split(' ')[1])
    expect(alive(grandchild)).toBe(true)
    const before = Date.now()
    const exit = await stopBareProcess(worker, 300)
    expect(Date.now() - before).toBeGreaterThanOrEqual(290)
    expect(exit.signal).toBe('SIGKILL')
    await new Promise((resolve) => setTimeout(resolve, 100))
    expect(alive(grandchild)).toBe(false)
  })
})

describe('descendantsOf', () => {
  it('lists every process below the root, the deepest first, and not the root or its siblings', () => {
    const table = [[1, 0], [10, 1], [11, 10], [12, 11], [13, 10], [20, 1], [21, 20]] as const
    expect(new Set(descendantsOf(10, table))).toEqual(new Set([11, 12, 13]))
    expect(descendantsOf(10, table).indexOf(12)).toBeLessThan(descendantsOf(10, table).indexOf(11))
    expect(descendantsOf(99, table)).toEqual([])
  })
})
