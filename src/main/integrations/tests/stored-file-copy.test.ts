import { fsyncSync, linkSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { copyBeside, copyHolding, copyOfUnusable, corruptCopiesOf, mustLeave, noCopyCause, readStoredFile } from '../stored-file.js'

vi.mock('node:fs', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs')>()
  return { ...actual, fsyncSync: vi.fn(actual.fsyncSync), writeFileSync: vi.fn(actual.writeFileSync) }
})

/** The flushes of one copy: its bytes, and its entry in the folder, where a folder can be opened (Windows cannot). */
const FLUSHES = process.platform === 'win32' ? 1 : 2

const folder = (): string => mkdtempSync(join(tmpdir(), 'orivon-stored-copy-'))
beforeEach(() => { vi.mocked(fsyncSync).mockClear() })

describe('the one copier of the stores', () => {
  it('counts a copy only once it is read back with the bytes of the file: a copy that differs is none and is taken away, and the store leaves the file as it is', async () => {
    const real = await vi.importActual<typeof import('node:fs')>('node:fs')
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    vi.mocked(writeFileSync).mockImplementationOnce((target) => { real.writeFileSync(target, '{ not') })
    const lines: string[] = []
    const read = readStoredFile(path, 1, (line) => { lines.push(line) })
    expect(read).toEqual({ kind: 'unreadable', kept: false, cause: 'not-json' })
    expect(mustLeave(read)).toBe(true)
    expect(lines.join('\n')).toContain('no copy could be kept')
    expect(readdirSync(dir)).toEqual(['things.json'])
    const again = readStoredFile(path, 1, () => {})
    expect(again).toEqual({ kind: 'unreadable', kept: true, cause: 'not-json' })
    expect(mustLeave(again)).toBe(false)
    expect(readdirSync(dir).sort()).toEqual(['things.json', 'things.json.corrupt'])
  })

  it('writes the copy to the disk before it counts, for the set-aside of a store and for a copy kept beside a file alike', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    readStoredFile(path, 1, () => {})
    expect(fsyncSync).toHaveBeenCalledTimes(FLUSHES)
    writeFileSync(join(dir, 'keys.json'), 'bytes')
    copyBeside(join(dir, 'keys.json'), 'keys.json.unreadable-', '7')
    expect(fsyncSync).toHaveBeenCalledTimes(2 * FLUSHES)
    expect(readFileSync(join(dir, 'keys.json.unreadable-7'), 'utf8')).toBe('bytes')
  })

  it('does not write again when the bytes already stand beside the file', () => {
    const dir = folder()
    const path = join(dir, 'things.json')
    writeFileSync(path, '{ not json at all')
    readStoredFile(path, 1, () => {})
    vi.mocked(fsyncSync).mockClear()
    readStoredFile(path, 1, () => {})
    expect(fsyncSync).not.toHaveBeenCalled()
  })
})

describe('which names beside a file count as copies of it', () => {
  const BYTES = '{ not json at all'
  const registryFile = (): { dir: string, path: string } => {
    const dir = folder()
    const path = join(dir, 'installed.json')
    writeFileSync(path, BYTES)
    return { dir, path }
  }

  it('does not take a name the person made for the copy: only .corrupt and .corrupt-<number>, which corruptCopiesOf lists', () => {
    const { dir, path } = registryFile()
    writeFileSync(join(dir, 'installed.json.corrupt-mine'), BYTES)
    expect(copyOfUnusable(path)).toBe('installed.json.corrupt')
    expect(corruptCopiesOf(path)).toEqual([join(dir, 'installed.json.corrupt')])
    expect(copyHolding(path, 'installed.json.corrupt', '')).toBe('installed.json.corrupt')
  })

  it('does not take a link to the file, hard or symbolic, for its copy, and writes a plain one beside it', () => {
    const { dir, path } = registryFile()
    linkSync(path, join(dir, 'installed.json.corrupt'))
    symlinkSync(path, join(dir, 'installed.json.corrupt-1'))
    expect(copyHolding(path, 'installed.json.corrupt', '')).toBeUndefined()
    expect(copyOfUnusable(path)).toBe('installed.json.corrupt-2')
    expect(readFileSync(join(dir, 'installed.json.corrupt-2'), 'utf8')).toBe(BYTES)
  })

  it('counts the names that cannot be copies of a file neither toward the copies used up nor against the copier', () => {
    const { dir, path } = registryFile()
    for (let n = 1; n < 40; n += 1) writeFileSync(join(dir, `installed.json.corrupt-${String(n)}`), `other ${String(n)}`)
    for (let n = 0; n < 40; n += 1) writeFileSync(join(dir, `installed.json.corrupt-mine-${String(n)}`), `mine ${String(n)}`)
    expect(noCopyCause(path)).toBeUndefined()
    expect(copyOfUnusable(path)).toBe('installed.json.corrupt')
  })

  it('says the copies are used up when the 64 names hold other bytes or are links, and the copier refuses for the same reason', () => {
    const { dir, path } = registryFile()
    for (let n = 2; n < 64; n += 1) writeFileSync(join(dir, `installed.json.corrupt-${String(n)}`), `other ${String(n)}`)
    linkSync(path, join(dir, 'installed.json.corrupt'))
    symlinkSync(path, join(dir, 'installed.json.corrupt-1'))
    expect(noCopyCause(path)).toBe('copies-used-up')
    expect(() => copyOfUnusable(path)).toThrow(/used up/)
    writeFileSync(join(dir, 'installed.json.corrupt-9'), BYTES)
    expect(noCopyCause(path)).toBeUndefined()
    expect(copyOfUnusable(path)).toBe('installed.json.corrupt-9')
  })

  it('says a file that is not there is gone', () => {
    expect(noCopyCause(join(folder(), 'installed.json'))).toBe('gone')
  })
})
