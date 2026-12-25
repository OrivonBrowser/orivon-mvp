import { chmodSync, lstatSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { writePrivate } from '../write-private.js'

/** While true, a write puts half of the text down and then fails, as a full disk does. */
const disk = vi.hoisted(() => ({ full: false }))
vi.mock('node:fs/promises', async (original) => {
  const real = await original<typeof import('node:fs/promises')>()
  return {
    ...real,
    open: async (...args: Parameters<typeof real.open>) => {
      const handle = await real.open(...args)
      const write = handle.writeFile.bind(handle)
      handle.writeFile = async (data) => {
        if (!disk.full) return await write(data)
        await write(String(data).slice(0, 3))
        throw new Error('ENOSPC')
      }
      return handle
    }
  }
})

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-write-private-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

describe.skipIf(process.platform === 'win32')('writePrivate', () => {
  it('writes a new file owner-only', async () => {
    const path = join(dir, 'new.csv')
    expect(await writePrivate(path, 'secret')).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('secret')
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('narrows a file that was already there and was readable by others, and replaces its content', async () => {
    const path = join(dir, 'old.csv')
    writeFileSync(path, 'old content that is longer than the new one')
    chmodSync(path, 0o644)
    expect(await writePrivate(path, 'new')).toBe(true)
    expect(readFileSync(path, 'utf8')).toBe('new')
    expect(statSync(path).mode & 0o777).toBe(0o600)
  })

  it('leaves no part of the text behind when a write fails part-way, and keeps the file that was there', async () => {
    const path = join(dir, 'earlier.csv')
    writeFileSync(path, 'earlier export')
    disk.full = true
    try {
      expect(await writePrivate(path, 'secret')).toBe(false)
      expect(await writePrivate(join(dir, 'new.csv'), 'secret')).toBe(false)
    } finally {
      disk.full = false
    }
    expect(readFileSync(path, 'utf8')).toBe('earlier export')
    expect(readdirSync(dir)).toEqual(['earlier.csv'])
  })

  it('writes through a link to the file it names', async () => {
    writeFileSync(join(dir, 'real.csv'), '')
    symlinkSync(join(dir, 'real.csv'), join(dir, 'link.csv'))
    expect(await writePrivate(join(dir, 'link.csv'), 'secret')).toBe(true)
    expect(lstatSync(join(dir, 'link.csv')).isSymbolicLink()).toBe(true)
    expect(readFileSync(join(dir, 'real.csv'), 'utf8')).toBe('secret')
  })

  it('reports a file it could not write', async () => {
    expect(await writePrivate(join(dir, 'missing', 'x.csv'), 'secret')).toBe(false)
  })
})
