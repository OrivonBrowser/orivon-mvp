import { mkdtempSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { groupNewFiles, writeFileAtomic } from '../atomic-write.js'

// Every fsync the writer makes, by the path it was made on, and by which way: `call` in the write itself, `close` off the main thread.
const synced = vi.hoisted(() => ({ call: [] as string[], close: [] as string[], fail: null as string | null, paths: new Map<number, string>() }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return {
    ...actual,
    openSync: (...args: Parameters<typeof actual.openSync>) => {
      const fd = actual.openSync(...args)
      synced.paths.set(fd, String(args[0]).replace(/\.\d+\.tmp$/, ''))
      return fd
    },
    fsyncSync: (fd: number) => {
      synced.call.push(synced.paths.get(fd) ?? '?')
      actual.fsyncSync(fd)
    }
  }
})

vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>()
  return {
    ...actual,
    open: async (...args: Parameters<typeof actual.open>) => {
      const path = String(args[0])
      const handle = await actual.open(...args)
      return {
        sync: async () => {
          synced.close.push(path)
          if (synced.fail === path) throw new Error('EIO: the disk refused')
          await handle.sync()
        },
        close: async () => { await handle.close() }
      }
    }
  }
})

describe('groupNewFiles', () => {
  let dir: string
  let path: string
  const all = (): boolean => true
  const reset = (): void => { synced.call.length = 0; synced.close.length = 0; synced.fail = null }

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'orivon-atomic-group-'))
    path = join(dir, 'value.json')
    reset()
  })
  afterEach(() => { vi.restoreAllMocks() })

  it('writes a file that existed with both fsyncs in the call', async () => {
    writeFileSync(path, 'before')
    const close = groupNewFiles(all)
    writeFileAtomic(path, 'after')
    expect(synced.call).toEqual([path, dir])
    expect(await close()).toBe(0)
    expect(synced.close).toEqual([])
  })

  it('writes a new file with no fsync until the close, then one for it and one for its folder, however often it was written', async () => {
    const close = groupNewFiles(all)
    for (const text of ['one', 'two', 'three']) {
      writeFileAtomic(path, text)
      expect(readFileSync(path, 'utf8')).toBe(text)
    }
    expect(synced.call).toEqual([])
    expect(synced.close).toEqual([])
    expect(await close()).toBe(1)
    expect(synced.close).toEqual([path, dir])
  })

  it('writes a new file the group does not name as always', async () => {
    const close = groupNewFiles((candidate) => candidate === join(dir, 'other.json'))
    writeFileAtomic(path, 'hello')
    expect(synced.call).toEqual([path, dir])
    expect(await close()).toBe(0)
  })

  it('is durable in the call after the close', async () => {
    const close = groupNewFiles(all)
    writeFileAtomic(path, 'in')
    await close()
    reset()
    writeFileAtomic(path, 'out')
    writeFileAtomic(join(dir, 'late.json'), 'out')
    expect(synced.call).toEqual([path, dir, join(dir, 'late.json'), dir])
  })

  it('skips a file that is gone by the close, and does nothing on a second close', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const close = groupNewFiles(all)
    writeFileAtomic(path, 'hello')
    unlinkSync(path)
    expect(await close()).toBe(0)
    expect(warned).not.toHaveBeenCalled()
    writeFileAtomic(path, 'again')
    reset()
    expect(await close()).toBe(0)
    expect(synced.close).toEqual([])
  })

  it('logs a failing sync once and does not throw', async () => {
    const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const close = groupNewFiles(all)
    writeFileAtomic(path, 'hello')
    writeFileAtomic(join(dir, 'second.json'), 'hello')
    synced.fail = path
    expect(await close()).toBe(1)
    expect(warned).toHaveBeenCalledTimes(1)
    expect(String(warned.mock.calls[0]?.[0])).toContain('1 of the files or folders')
  })

  it('makes the files of overlapping groups durable when the last one closes', async () => {
    const other = join(dir, 'other.json')
    const first = groupNewFiles((candidate) => candidate === path)
    writeFileAtomic(path, 'hello')
    const second = groupNewFiles((candidate) => candidate === other)
    writeFileAtomic(other, 'hello')
    expect(await first()).toBe(0)
    writeFileAtomic(path, 'still grouped')
    expect(synced.call).toEqual([])
    expect(synced.close).toEqual([])
    expect(await second()).toBe(2)
    expect(synced.close.filter((each) => each !== dir).sort()).toEqual([other, path])
    expect(synced.close.filter((each) => each === dir)).toHaveLength(1)
  })
})
