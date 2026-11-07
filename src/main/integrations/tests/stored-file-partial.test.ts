import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import type { PathLike, Stats } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { copyBeside, copyOfUnusable, corruptCopiesOf, isStoredFileBlocked, noCopyCause, readStoredFile } from '../stored-file.js'

/** What the copier meets: the flushes it makes with the names the folder held at the time, the hard links it is refused, and a file system that numbers no file. */
const fs = vi.hoisted(() => ({ fds: new Map<number, string>(), syncs: [] as Array<{ path: string, names: string[] }>, noLinks: false, noInodes: false }))

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  const numbered = <T extends Stats | undefined>(stats: T): T => fs.noInodes && stats !== undefined ? Object.assign(Object.create(Object.getPrototypeOf(stats)) as object, stats, { ino: 0 }) as T : stats
  return {
    ...actual,
    // The folder's names in the same order everywhere, so a test says which entry a clean-up meets first.
    readdirSync: ((...args: Parameters<typeof actual.readdirSync>) => {
      const found = (actual.readdirSync as (...a: unknown[]) => unknown)(...args)
      return Array.isArray(found) && found.every((each) => typeof each === 'string') ? [...found as string[]].sort() : found
    }) as typeof actual.readdirSync,
    statSync: ((...args: Parameters<typeof actual.statSync>) => numbered((actual.statSync as (...a: unknown[]) => Stats | undefined)(...args))) as typeof actual.statSync,
    lstatSync: ((...args: Parameters<typeof actual.lstatSync>) => numbered((actual.lstatSync as (...a: unknown[]) => Stats | undefined)(...args))) as typeof actual.lstatSync,
    linkSync: (from: PathLike, to: PathLike) => {
      if (fs.noLinks) throw Object.assign(new Error('operation not permitted'), { code: 'EPERM' })
      actual.linkSync(from, to)
    },
    openSync: ((path: PathLike, ...rest: unknown[]) => {
      const fd = (actual.openSync as (...args: unknown[]) => number)(path, ...rest)
      fs.fds.set(fd, String(path))
      return fd
    }) as typeof actual.openSync,
    fsyncSync: (fd: number) => {
      const path = fs.fds.get(fd) ?? ''
      try {
        fs.syncs.push({ path, names: actual.readdirSync(actual.statSync(path).isDirectory() ? path : dirname(path)) })
      } catch {
        fs.syncs.push({ path, names: [] })
      }
      actual.fsyncSync(fd)
    }
  }
})

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
  fs.syncs.length = 0
  fs.noLinks = false
  fs.noInodes = false
})

const BYTES = '{ not json at all'
function filed (name = 'things.json'): { dir: string, path: string } {
  const dir = mkdtempSync(join(tmpdir(), 'orivon-stored-partial-'))
  dirs.push(dir)
  const path = join(dir, name)
  writeFileSync(path, BYTES)
  return { dir, path }
}
const names = (dir: string): string[] => readdirSync(dir).sort()

describe('a copy written under a partial name', () => {
  it('is not at its name until all of it is on the disk, and the folder is flushed once it is', () => {
    const { dir, path } = filed()

    expect(copyOfUnusable(path)).toBe('things.json.corrupt')

    const copy = fs.syncs.find((sync) => sync.path.includes('things.json.corrupt'))
    expect(copy?.names, 'the flush of the copy').toContain('things.json.corrupt.partial')
    expect(copy?.names, 'the flush of the copy').not.toContain('things.json.corrupt')
    const folder = fs.syncs.find((sync) => sync.path === dir)
    expect(folder?.names, 'the flush of the folder').toContain('things.json.corrupt')
    expect(folder?.names, 'the flush of the folder').not.toContain('things.json.corrupt.partial')
    expect(names(dir)).toEqual(['things.json', 'things.json.corrupt'])
  })

  it('is no copy of the file when a stop left it: it is neither listed nor counted, and the next copy is made and takes it away', () => {
    const { dir, path } = filed()
    writeFileSync(join(dir, 'things.json.corrupt.partial'), BYTES.slice(0, 4))
    for (let n = 1; n < 64; n += 1) writeFileSync(join(dir, `things.json.corrupt-${String(n)}.partial`), `stopped ${String(n)}`)

    expect(corruptCopiesOf(path)).toEqual([])
    expect(noCopyCause(path)).toBeUndefined()
    expect(copyOfUnusable(path)).toBe('things.json.corrupt')

    expect(names(dir)).toEqual(['things.json', 'things.json.corrupt'])
    expect(readFileSync(`${path}.corrupt`, 'utf8')).toBe(BYTES)
  })

  it('is given a name that stands nowhere: a name taken by anything is passed over for the next, and the partial is taken away', () => {
    const { dir, path } = filed()
    mkdirSync(join(dir, 'things.json.corrupt'))
    writeFileSync(join(dir, 'things.json.corrupt-1'), 'other bytes')

    expect(copyOfUnusable(path)).toBe('things.json.corrupt-2')

    expect(names(dir)).toEqual(['things.json', 'things.json.corrupt', 'things.json.corrupt-1', 'things.json.corrupt-2'])
    expect(readFileSync(join(dir, 'things.json.corrupt-1'), 'utf8')).toBe('other bytes')
  })

  it('is renamed into place where the file system has no hard links, and then too never over a name that stands', () => {
    const { dir, path } = filed()
    fs.noLinks = true

    expect(copyOfUnusable(path)).toBe('things.json.corrupt')
    writeFileSync(join(dir, 'other.json'), 'second again')
    writeFileSync(join(dir, 'other.json.corrupt'), 'a copy of the person')

    expect(copyBeside(join(dir, 'other.json'), 'other.json.corrupt', '')).toBe('other.json.corrupt-1')

    expect(readFileSync(join(dir, 'other.json.corrupt'), 'utf8')).toBe('a copy of the person')
    expect(readFileSync(join(dir, 'other.json.corrupt-1'), 'utf8')).toBe('second again')
    expect(names(dir).filter((name) => name.endsWith('.partial'))).toEqual([])
  })
})

describe('an entry that stands at the partial name of a copy', () => {
  it('does not block the store: a folder there is passed over for the next name, as a folder at the name of the copy is', () => {
    const { dir, path } = filed('installed.json')
    mkdirSync(join(dir, 'installed.json.corrupt.partial'))

    expect(readStoredFile(path, 1, () => {})).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })

    expect(isStoredFileBlocked(path)).toBe(false)
    expect(names(dir)).toEqual(['installed.json', 'installed.json.corrupt-1', 'installed.json.corrupt.partial'])
    expect(readFileSync(join(dir, 'installed.json.corrupt-1'), 'utf8')).toBe(BYTES)
  })

  it('does not end the clean-up of the partial copies an earlier stop left: the others are taken away', () => {
    const { dir, path } = filed()
    mkdirSync(join(dir, 'things.json.corrupt-1.partial'))
    writeFileSync(join(dir, 'things.json.corrupt-2.partial'), 'stopped 2')
    writeFileSync(join(dir, 'things.json.corrupt-3.partial'), 'stopped 3')

    expect(copyOfUnusable(path)).toBe('things.json.corrupt')

    expect(names(dir)).toEqual(['things.json', 'things.json.corrupt', 'things.json.corrupt-1.partial'])
  })
})

describe('a name that is taken', () => {
  it('costs no write and no flush: only the copy that is made is written to the disk', () => {
    const { dir, path } = filed()
    writeFileSync(join(dir, 'things.json.corrupt'), 'other bytes')
    mkdirSync(join(dir, 'things.json.corrupt-1'))
    for (let n = 2; n < 6; n += 1) writeFileSync(join(dir, `things.json.corrupt-${String(n)}`), `taken ${String(n)}`)

    expect(copyOfUnusable(path)).toBe('things.json.corrupt-6')

    expect(fs.syncs.filter((sync) => sync.path.endsWith('.partial')).map((sync) => sync.path)).toEqual([join(dir, 'things.json.corrupt-6.partial')])
    expect(fs.syncs.filter((sync) => sync.path === dir)).toHaveLength(1)
    expect(names(dir)).toHaveLength(8)
  })
})

describe('a copy on a file system that numbers no file', () => {
  it('is the copy of the file when the bytes stand beside it, where every inode reads 0: a second copy is not made', () => {
    const { dir, path } = filed()
    fs.noInodes = true

    expect(copyOfUnusable(path)).toBe('things.json.corrupt')
    expect(copyOfUnusable(path)).toBe('things.json.corrupt')
    expect(copyOfUnusable(path)).toBe('things.json.corrupt')

    expect(names(dir)).toEqual(['things.json', 'things.json.corrupt'])
  })
})

describe('a copy with an ending of its own', () => {
  it('is named by the prefix, the stamp and the ending, a number going before the ending, and only such names are the copies', () => {
    const { dir, path } = filed('connections.json')
    const options = { ending: '.json' }
    writeFileSync(join(dir, 'connections.set-aside-1000.json.bak'), BYTES)
    writeFileSync(join(dir, 'connections.set-aside-1000.json.partial'), 'stopped')

    expect(copyBeside(path, 'connections.set-aside-', '1000', options)).toBe('connections.set-aside-1000.json')
    expect(copyBeside(path, 'connections.set-aside-', '1000', options)).toBe('connections.set-aside-1000.json')
    writeFileSync(path, 'other bytes')
    expect(copyBeside(path, 'connections.set-aside-', '1000', options)).toBe('connections.set-aside-1000-1.json')

    expect(names(dir)).toEqual(['connections.json', 'connections.set-aside-1000-1.json', 'connections.set-aside-1000.json', 'connections.set-aside-1000.json.bak'])
  })

  it('is made of a file past what the stores keep only when the caller says how large a file it takes', () => {
    const { dir, path } = filed('connections.json')
    writeFileSync(path, Buffer.alloc(8 * 1024 * 1024 + 1, 0x20))

    expect(() => copyBeside(path, 'connections.set-aside-', '1000', { ending: '.json' })).toThrow(/too large/)
    expect(copyBeside(path, 'connections.set-aside-', '1000', { ending: '.json', maxBytes: 16 * 1024 * 1024 })).toBe('connections.set-aside-1000.json')
    expect(() => copyBeside(path, 'connections.set-aside-', '2000', { ending: '.json', maxBytes: 1024 })).toThrow(/too large/)

    expect(names(dir)).toEqual(['connections.json', 'connections.set-aside-1000.json'])
  })
})
