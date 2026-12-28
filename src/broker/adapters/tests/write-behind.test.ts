import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

/** The disk confirms a file when the test says so, and `inUse` says how many it was asked at once. */
const disk = vi.hoisted(() => ({ asked: [] as Array<(error: Error | null) => void>, most: 0, noLinks: false }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    fsync: (_fd: number, done: (error: Error | null) => void) => { disk.asked.push(done); disk.most = Math.max(disk.most, disk.asked.length) },
    linkSync: (...args: Parameters<typeof actual.linkSync>) => { if (disk.noLinks) throw Object.assign(new Error('no links here'), { code: 'EPERM' }); actual.linkSync(...args) }
  }
})

const confirmOne = async (error: Error | null = null): Promise<void> => { disk.asked.shift()?.(error); await new Promise((resolve) => { setTimeout(resolve, 20) }) }

let dir: string
let grants: string
let path: string

/** A run of the browser: the module as a new process has it, started over the same folder. */
async function run (): Promise<{ write: (text: string) => void, restored: number }> {
  vi.resetModules()
  const { startWriteBehind, writeFileBehind } = await import('../write-behind.js')
  const restored = startWriteBehind(dir)
  return { write: (text) => { writeFileBehind(path, text) }, restored }
}

const read = (): string => readFileSync(path, 'utf8')
const besides = (): string[] => readdirSync(grants).filter((name) => name !== 'grants.json')

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-behind-'))
  grants = join(dir, 'grants', 'a site')
  path = join(grants, 'grants.json')
  mkdirSync(grants, { recursive: true })
  disk.asked.length = 0
  disk.most = 0
  disk.noLinks = false
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe.skipIf(process.platform === 'win32')('writeFileBehind', () => {
  it('is read at once, before the disk has confirmed it, and leaves nothing beside it once the disk has', async () => {
    const { write } = await run()
    write('one')
    expect(read()).toBe('one')
    expect(besides()).toHaveLength(1)
    await confirmOne()
    expect(besides()).toEqual([])
  })

  it('asks the disk for one file at a time, and only for the newest version of a file that waits', async () => {
    const { write } = await run()
    for (const text of ['one', 'two', 'three', 'four']) write(text)
    await confirmOne()
    expect(besides()).toHaveLength(1)
    await confirmOne()
    expect([disk.asked.length, disk.most]).toEqual([0, 1])
    expect(read()).toBe('four')
    expect(besides()).toEqual([])
  })

  it('writes as before, waiting for the disk, where no link can be made or before the start has said which folder is its own', async () => {
    const { write } = await run()
    writeFileSync(path, 'zero')
    disk.noLinks = true
    write('one')
    expect([read(), besides(), disk.asked.length]).toEqual(['one', [], 0])
    vi.resetModules()
    const { writeFileBehind } = await import('../write-behind.js')
    writeFileBehind(path, 'two')
    expect([read(), besides(), disk.asked.length]).toEqual(['two', [], 0])
  })

  it('keeps the permission bits it is given', async () => {
    vi.resetModules()
    const { startWriteBehind, writeFileBehind } = await import('../write-behind.js')
    startWriteBehind(dir)
    writeFileBehind(path, 'one', 0o600)
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })
})

describe.skipIf(process.platform === 'win32')('the start after the computer stopped', () => {
  it('puts back the last version the disk had when the new one is not whole', async () => {
    const { write } = await run()
    write('confirmed')
    await confirmOne()
    write('second')
    write('third')
    writeFileSync(path, '')
    expect((await run()).restored).toBe(1)
    expect(read()).toBe('confirmed')
    expect(besides()).toEqual([])
  })

  it('removes a file that had no version before and is not whole', async () => {
    const { write } = await run()
    write('first')
    writeFileSync(path, 'fir')
    expect((await run()).restored).toBe(1)
    expect(readdirSync(grants)).toEqual([])
  })

  it('keeps the new version when it is whole, as after a crash of the browser alone', async () => {
    const { write } = await run()
    write('first')
    await confirmOne()
    write('second')
    expect((await run()).restored).toBe(0)
    expect(read()).toBe('second')
    expect(besides()).toEqual([])
  })

  it('never brings back a file the browser removed, at the start or under a later write', async () => {
    const first = await run()
    first.write('a grant')
    await confirmOne()
    first.write('a second grant')
    rmSync(path)
    expect((await run()).restored).toBe(0)
    expect(readdirSync(grants)).toEqual([])

    const second = await run()
    second.write('a grant')
    await confirmOne()
    second.write('a second grant')
    rmSync(path)
    second.write('after it was taken back')
    writeFileSync(path, '')
    await run()
    expect(readdirSync(grants)).toEqual([])
  })

  it('keeps nothing of a file the browser removed and wrote again before the disk confirmed it', async () => {
    const { write } = await run()
    write('a grant')
    await confirmOne()
    write('a second grant')
    rmSync(path)
    write('after it was taken back')
    await confirmOne()
    await confirmOne()
    expect((await run()).restored).toBe(0)
    expect([read(), besides()]).toEqual(['after it was taken back', []])
  })

  it('lets nothing an earlier run left speak for a file written since', async () => {
    const { write } = await run()
    write('first')
    linkSync(path, `${path}.${'0'.repeat(32)}.deadbeef-1.was`)
    await confirmOne()
    write('second')
    await confirmOne()
    expect((await run()).restored).toBe(0)
    expect(read()).toBe('second')
    expect(besides()).toEqual([])
  })

  it('keeps the version beside a file whose write the disk refused, until a later one is confirmed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { write } = await run()
    write('first')
    await confirmOne()
    write('second')
    await confirmOne(new Error('EIO'))
    expect(besides()).toHaveLength(1)
    write('third')
    await confirmOne()
    expect(besides()).toEqual([])
    warn.mockRestore()
  })
})
