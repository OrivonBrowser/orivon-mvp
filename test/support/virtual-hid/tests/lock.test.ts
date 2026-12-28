import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { acquireMachineLock } from '../lock.ts'

const LOCK_MODULE = fileURLToPath(new URL('../lock.ts', import.meta.url))
let dir = ''
let path = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-lock-test-'))
  path = join(dir, 'lock')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

// The lock is flock(1) of util-linux, and it guards the virtual HID devices, which are made through uhid: both exist on Linux only.
// Windows has no flock and macOS ships none; specs ask virtualHidAvailable() before taking the lock.
describe.skipIf(process.platform !== 'linux')('machine lock (flock and uhid: Linux only)', () => {
  it('keeps a second taker out while the first holds it, names the file and why, and lets it in once the first lets go', async () => {
    const first = await acquireMachineLock(path, 5)
    await expect(acquireMachineLock(path, 1)).rejects.toThrow(new RegExp(`${path} was not free within 1 s.*another run is using virtual devices`))
    first.release()
    const second = await acquireMachineLock(path, 10)
    second.release()
    second.release()
  })

  it('says once that it waits when the lock is not free at once', async () => {
    const first = await acquireMachineLock(path, 5)
    let said = 0
    const waiting = acquireMachineLock(path, 10, () => { said += 1 })
    await new Promise((resolve) => setTimeout(resolve, 1500))
    expect(said).toBe(1)
    first.release()
    ;(await waiting).release()
    expect(said).toBe(1)
  })

  it('is let go by the kernel when its holder is killed, with no release', async () => {
    const script = `import { acquireMachineLock } from ${JSON.stringify(LOCK_MODULE)}; await acquireMachineLock(${JSON.stringify(path)}, 5); console.log('held'); setInterval(() => {}, 1000)`
    const owner = spawn(process.execPath, ['--no-warnings', '--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] })
    await new Promise<void>((resolve, reject) => {
      owner.stdout.on('data', (chunk: Buffer) => { if (chunk.toString().includes('held')) resolve() })
      owner.on('exit', () => { reject(new Error('the owner ended before it held the lock')) })
    })
    await expect(acquireMachineLock(path, 1)).rejects.toThrow(/was not free/)
    owner.removeAllListeners('exit')
    owner.kill('SIGKILL')
    const taken = await acquireMachineLock(path, 10)
    taken.release()
  })
})
